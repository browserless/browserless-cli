import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ApiError, PreconditionError } from '../errors.js';
import { isSignInBase } from '../utils/browserless-hosts.js';
import { onInterrupt } from '../utils/interrupt.js';
import { windowsSystemExe } from '../utils/windows-system-exe.js';
import { signInJson } from './sign-in-json.js';

const unavailable =
  'Browser sign-in is unavailable right now. Paste a token instead: echo $TOKEN | browserless auth login';
const unavailableError = () =>
  new ApiError(unavailable, 0, undefined, 'sign-in-unavailable');
export const SIGN_IN_TIMEOUT_MS = 300_000;

export const browserLoginDeps = {
  spawn,
  openUrl: (url: string): void => {
    const [command, ...args] =
      process.platform === 'darwin'
        ? ['open']
        : process.platform === 'win32'
          ? [windowsSystemExe('rundll32.exe'), 'url.dll,FileProtocolHandler']
          : ['xdg-open'];
    const child = browserLoginDeps.spawn(command, [...args, url], {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => undefined);
    child.unref();
  },
};

interface Discovery {
  authorization_endpoint?: unknown;
  token_endpoint?: unknown;
  registration_endpoint?: unknown;
  code_challenge_methods_supported?: unknown;
}

export const signInWithBrowser = async ({
  mcpBase,
  openBrowser,
  onUrl,
  timeoutMs = SIGN_IN_TIMEOUT_MS,
}: {
  mcpBase: string;
  openBrowser: boolean;
  onUrl: (url: string) => void;
  timeoutMs?: number;
}): Promise<{ accessToken: string }> => {
  if (!isSignInBase(mcpBase)) throw unavailableError();
  const origin = new URL(mcpBase).origin;
  const request = <T>(
    url: URL | string,
    init: RequestInit = {},
    timeout = 15_000,
  ) => signInJson<T>(url, init, timeout, unavailable, 'sign-in-unavailable');
  const discovery = await request<Discovery | null>(
    `${mcpBase}/.well-known/oauth-authorization-server`,
    {},
    10_000,
  );
  const endpoint = (value: unknown): URL => {
    const url = typeof value === 'string' ? URL.parse(value) : null;
    if (url?.origin !== origin || url.username || url.password || url.hash)
      throw unavailableError();
    return url;
  };
  if (
    !Array.isArray(discovery?.code_challenge_methods_supported) ||
    !discovery.code_challenge_methods_supported.includes('S256')
  ) {
    throw unavailableError();
  }
  const authorize = endpoint(discovery.authorization_endpoint);
  const register = endpoint(discovery.registration_endpoint);
  const token = endpoint(discovery.token_endpoint);

  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  let finishCallback!: (code: string | null) => void;
  const callback = new Promise<string | null>((resolve) => {
    finishCallback = resolve;
  });
  let accepting = false;
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '', 'http://127.0.0.1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (req.method !== 'GET' || url?.pathname !== '/callback') {
      res.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code');
    const denied = url.searchParams.has('error');
    if (
      !accepting ||
      url.searchParams.get('state') !== state ||
      (!code && !denied)
    ) {
      res.writeHead(400).end('This sign-in link is not for this terminal.');
      return;
    }
    accepting = false;
    res
      .writeHead(denied ? 400 : 200)
      .end(
        denied
          ? 'Sign-in was cancelled or denied.'
          : 'Return to the terminal to finish signing in to Browserless.',
        () => finishCallback(denied ? null : code),
      );
  });
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  const dispose = onInterrupt(close);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening').catch(() => {
      throw unavailableError();
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw unavailableError();
    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    const client = await request<{ client_id?: unknown } | null>(register, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Browserless CLI',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    if (typeof client?.client_id !== 'string' || !client.client_id.trim())
      throw unavailableError();
    const params = {
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
      scope: 'email',
    };
    for (const [key, value] of Object.entries(params))
      authorize.searchParams.set(key, value);
    accepting = true;
    onUrl(authorize.href);
    if (openBrowser) browserLoginDeps.openUrl(authorize.href);
    const timedOut = Symbol();
    const code = await Promise.race([
      callback,
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), timeoutMs);
      }),
    ]);
    if (code === timedOut)
      throw new PreconditionError(
        'Timed out waiting for browser sign-in. On a remote machine, paste a token instead: echo $TOKEN | browserless auth login',
        'sign-in-timeout',
      );
    if (code === null)
      throw new PreconditionError(
        'Sign-in was cancelled or denied.',
        'sign-in-denied',
      );
    await close();

    const result = await request<{ access_token?: unknown } | null>(token, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: verifier,
      }),
    });
    if (typeof result?.access_token !== 'string' || !result.access_token.trim())
      throw unavailableError();
    return { accessToken: result.access_token };
  } finally {
    clearTimeout(timer);
    await close();
    dispose();
  }
};
