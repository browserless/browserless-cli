import { fetchAccountApiKey } from '../api/account-key.js';
import { validateToken } from '../api/auth.js';
import { signInWithBrowser } from '../api/browser-login.js';
import { persistToken } from '../auth/store.js';
import { ApiError, PreconditionError } from '../errors.js';
import { canonicalCloudServer } from '../regions.js';
import { recordToken } from '../telemetry/token-cache.js';
import {
  apiBaseUrl,
  isSignInBase,
  MCP_URL_ENV,
  mcpBaseUrl,
} from '../utils/browserless-hosts.js';

export const storeValidatedToken = async (
  server: string,
  token: string,
): Promise<void> => {
  recordToken({ token, server });
  const { mode, warning } = await persistToken({ server, token });
  console.log(
    mode === 'keychain'
      ? `✓ Token saved to OS keychain for ${server}`
      : `✓ Token saved to ~/.browserless/config.json for ${server}`,
  );
  if (warning) console.log(`! ${warning}`);
};

export const signInAndStoreKey = async ({
  server: requestedServer,
  openBrowser,
}: {
  server: string;
  openBrowser: boolean;
}): Promise<void> => {
  const canonical = canonicalCloudServer(requestedServer);
  const server = canonical ?? requestedServer;
  if (
    !canonical &&
    (!process.env[MCP_URL_ENV]?.trim() || !isSignInBase(server))
  ) {
    throw new PreconditionError(
      'Browser sign-in works only with Browserless cloud. For a self-hosted server, pass a token: echo $TOKEN | browserless auth login --server <url>',
      'browser-login-unsupported-server',
    );
  }
  const mcpBase = mcpBaseUrl();
  const apiBase = apiBaseUrl();
  if (!isSignInBase(apiBase)) {
    throw new PreconditionError(
      'BROWSERLESS_API_URL must be https://*.browserless.io or a localhost address.',
      'untrusted-api-url',
    );
  }
  const { accessToken } = await signInWithBrowser({
    mcpBase,
    openBrowser,
    onUrl: (url) =>
      process.stderr.write(`Sign in to Browserless in your browser:\n${url}\n`),
  });
  const key = await fetchAccountApiKey({ apiBase, accessToken });
  const valid = await validateToken({ server, token: key }).catch(
    (err: unknown) => {
      throw new ApiError(
        'Could not validate the API key after sign-in. Try again or paste a token instead.',
        err instanceof ApiError ? err.status : 0,
        undefined,
        'sign-in-key-fetch-failed',
      );
    },
  );
  if (!valid)
    throw new PreconditionError(
      `Browserless returned a key that ${server} rejected.`,
      'invalid-token',
    );
  await storeValidatedToken(server, key);
};
