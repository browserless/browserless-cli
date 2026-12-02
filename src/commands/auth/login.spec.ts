import { expect } from 'chai';
import { Command } from 'commander';
import sinon from 'sinon';
import { setupTempHome, TempHome } from '../../test-helpers/temp-home.js';
import { startStubServer, StubServer } from '../../test-helpers/stub-server.js';
import { captureAndClear } from '../../test-helpers/env.js';
import {
  installFakeKeychain,
  uninstallFakeKeychain,
} from '../../test-helpers/mock-keychain.js';
import {
  getRecordedToken,
  _resetRecordedTokenForTests,
} from '../../telemetry/token-cache.js';
import { registerAuthLogin } from './login.js';
import { registerAuthStatus } from './status.js';

const sfo = 'https://production-sfo.browserless.io';

describe('auth login telemetry', () => {
  let home: TempHome;
  let stub: StubServer;

  beforeEach(async () => {
    home = await setupTempHome();
    stub = await startStubServer();
    installFakeKeychain({});
    _resetRecordedTokenForTests();
  });
  afterEach(async () => {
    uninstallFakeKeychain();
    await stub.close();
    await home.cleanup();
  });

  for (const [label, cloudServer] of [
    ['a self-hosted test endpoint', undefined],
    ['a trailing slash', `${sfo}/`],
    ['trailing whitespace', `${sfo} `],
  ] as const) {
    it(`starts link-only sign-in with ${label} and persists the validated account key`, async () => {
      const server = cloudServer ?? stub.url;
      const restoreEnv = captureAndClear(['BROWSERLESS_TOKEN']);
      const fetchOriginal = globalThis.fetch;
      const fetchStub =
        cloudServer &&
        sinon.stub(globalThis, 'fetch').callsFake((input, init) => {
          const url = new URL(String(input));
          if (url.origin === sfo) {
            expect(url.href).to.equal(
              `${sfo}/profiles?token=fresh-key&limit=1`,
            );
            return Promise.resolve(new Response('[]'));
          }
          return fetchOriginal(input, init);
        });
      const log = sinon.stub(console, 'log');
      const previous = {
        BROWSERLESS_MCP_URL: process.env.BROWSERLESS_MCP_URL,
        BROWSERLESS_API_URL: process.env.BROWSERLESS_API_URL,
      };
      Object.assign(process.env, {
        BROWSERLESS_MCP_URL: stub.url,
        BROWSERLESS_API_URL: stub.url,
      });
      stub.respond(({ url }) => ({
        status: 200,
        body: JSON.stringify(
          {
            '/.well-known/oauth-authorization-server': {
              authorization_endpoint: `${stub.url}/authorize`,
              registration_endpoint: `${stub.url}/register`,
              token_endpoint: `${stub.url}/token`,
              code_challenge_methods_supported: ['S256'],
            },
            '/register': { client_id: 'client', client_secret: 'unused' },
            '/token': { access_token: 'session' },
            '/graphql': { data: { account: { apiKey: 'fresh-key' } } },
          }[url] ?? [],
        ),
      }));
      const program = new Command();
      program.exitOverride();
      registerAuthLogin(program);
      registerAuthStatus(program);
      const write = process.stderr.write;
      const isTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
      Object.defineProperty(process.stdin, 'isTTY', {
        value: true,
        configurable: true,
      });
      let callback: Promise<void> | undefined;
      process.stderr.write = (chunk: string) => {
        const link = chunk.match(/http:\/\/[^\s]+\/authorize\?[^\s]+/)?.[0];
        if (!link) return true;
        const args = new URL(link).searchParams;
        const target = new URL(args.get('redirect_uri')!);
        target.searchParams.set('code', 'test-code');
        target.searchParams.set('state', args.get('state')!);
        callback = fetch(target).then(async (res) => {
          expect(res.status).to.equal(200);
          await res.text();
        });
        return true;
      };
      try {
        await program.parseAsync(
          ['login', '--no-browser', '--server', server],
          { from: 'user' },
        );
        await callback;
        expect(getRecordedToken()).to.deep.equal({
          token: 'fresh-key',
          server: cloudServer ? sfo : stub.url,
        });
        if (cloudServer) {
          await program.parseAsync(['status', '--region', 'sfo'], {
            from: 'user',
          });
          expect(log.args.flat()).to.include('token source:     keychain');
          expect(log.args.flat()).to.include('token check:      valid');
        }
        expect(
          stub.recorded.find((r) => r.url === '/graphql')?.headers
            .authorization,
        ).to.equal('Bearer session');
        expect(
          stub.recorded.find((r) => r.url === '/token')?.body,
        ).not.to.contain('client_secret');
      } finally {
        if (fetchStub) fetchStub.restore();
        log.restore();
        restoreEnv();
        process.stderr.write = write;
        if (isTTY) Object.defineProperty(process.stdin, 'isTTY', isTTY);
        else Reflect.deleteProperty(process.stdin, 'isTTY');
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  }

  it('records the validated token so the login is tracked', async () => {
    // 200 on the GET /profiles probe → validateToken returns true.
    stub.setResponse(200, '[]');
    const program = new Command();
    program.exitOverride();
    registerAuthLogin(program);

    await program.parseAsync(['login', 'tok-login', '--server', stub.url], {
      from: 'user',
    });

    expect(getRecordedToken()).to.deep.equal({
      token: 'tok-login',
      server: stub.url,
    });
  });
});
