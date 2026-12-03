import { expect } from 'chai';
import { ChildProcess } from 'node:child_process';
import sinon from 'sinon';
import { browserLoginDeps, signInWithBrowser } from './browser-login.js';
import {
  startStubServer,
  type StubServer,
} from '../test-helpers/stub-server.js';

it('opens the Windows sign-in URL with the System32 helper', () => {
  const sandbox = sinon.createSandbox();
  try {
    sandbox.stub(process, 'platform').value('win32');
    const launch = sandbox
      .stub(browserLoginDeps, 'spawn')
      .returns(new ChildProcess());
    const url = 'https://example.com/sign-in';
    browserLoginDeps.openUrl(url);
    expect(launch.firstCall.args.slice(0, 2)).to.deep.equal([
      `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\rundll32.exe`,
      ['url.dll,FileProtocolHandler', url],
    ]);
  } finally {
    sandbox.restore();
  }
});

describe('browser sign-in', () => {
  let service: StubServer;
  beforeEach(async () => {
    service = await startStubServer();
  });
  afterEach(async () => service.close());

  const configure = (overrides = {}) =>
    service.respond(({ url }) => ({
      status: 200,
      body: JSON.stringify(
        url === '/register'
          ? { client_id: 'client' }
          : {
              authorization_endpoint: `${service.url}/authorize`,
              registration_endpoint: `${service.url}/register`,
              token_endpoint: `${service.url}/token`,
              code_challenge_methods_supported: ['S256'],
              ...overrides,
            },
      ),
    }));

  it('rejects discovery endpoints on another origin before registration', async () => {
    configure({ token_endpoint: 'http://127.0.0.1:2/token' });
    const outcome = await signInWithBrowser({
      mcpBase: service.url,
      openBrowser: false,
      onUrl: () => expect.fail(),
    }).catch((err: unknown) => err);
    expect(outcome).to.have.property('code', 'sign-in-unavailable');
    expect(service.recorded.map(({ url }) => url)).to.deep.equal([
      '/.well-known/oauth-authorization-server',
    ]);
  });

  it('ignores mismatched state and then accepts a valid denial', async () => {
    configure();
    let result: Promise<number[]> | undefined;
    const outcome = await signInWithBrowser({
      mcpBase: service.url,
      openBrowser: false,
      timeoutMs: 2_000,
      onUrl: (link) => {
        const args = new URL(link).searchParams;
        const callback = new URL(args.get('redirect_uri')!);
        result = (async () => {
          callback.search = '?state=wrong&code=ignored';
          const first = await fetch(callback);
          await first.text();
          callback.search = new URLSearchParams({
            state: args.get('state')!,
            error: 'access_denied',
          }).toString();
          const second = await fetch(callback);
          await second.text();
          return [first.status, second.status];
        })();
      },
    }).catch((err: unknown) => err);
    expect(await result).to.deep.equal([400, 400]);
    expect(outcome).to.have.property('code', 'sign-in-denied');
    expect(service.recorded.some(({ url }) => url === '/token')).to.equal(
      false,
    );
  });

  it('closes the callback listener on timeout', async () => {
    configure();
    let target = '';
    const outcome = await signInWithBrowser({
      mcpBase: service.url,
      openBrowser: false,
      timeoutMs: 50,
      onUrl: (link) => {
        target = new URL(link).searchParams.get('redirect_uri')!;
      },
    }).catch((err: unknown) => err);
    expect(outcome).to.have.property('code', 'sign-in-timeout');
    expect(new URL(target).hostname).to.equal('127.0.0.1');
    expect(await fetch(target).catch((err: unknown) => err)).to.be.instanceOf(
      TypeError,
    );
  });
});
