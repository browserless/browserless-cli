import { expect } from 'chai';
import { Command } from 'commander';
import { setupTempHome, TempHome } from '../../test-helpers/temp-home.js';
import { startStubServer, StubServer } from '../../test-helpers/stub-server.js';
import {
  installFakeKeychain,
  uninstallFakeKeychain,
} from '../../test-helpers/mock-keychain.js';
import {
  getRecordedToken,
  _resetRecordedTokenForTests,
} from '../../telemetry/token-cache.js';
import { registerAuthLogin } from './login.js';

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

  it('starts link-only sign-in and persists the validated account key', async () => {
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
        ['login', '--no-browser', '--server', stub.url],
        { from: 'user' },
      );
      await callback;
      expect(getRecordedToken()).to.deep.equal({
        token: 'fresh-key',
        server: stub.url,
      });
      expect(
        stub.recorded.find((r) => r.url === '/graphql')?.headers.authorization,
      ).to.equal('Bearer session');
      expect(
        stub.recorded.find((r) => r.url === '/token')?.body,
      ).not.to.contain('client_secret');
    } finally {
      process.stderr.write = write;
      if (isTTY) Object.defineProperty(process.stdin, 'isTTY', isTTY);
      else Reflect.deleteProperty(process.stdin, 'isTTY');
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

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
