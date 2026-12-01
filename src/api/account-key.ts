import { ApiError, PreconditionError } from '../errors.js';
import { isSignInBase } from '../utils/browserless-hosts.js';
import { signInJson } from './sign-in-json.js';

const keyFetchFailed =
  'Could not read your API key after sign-in. Paste a token instead: echo $TOKEN | browserless auth login';

export const fetchAccountApiKey = async ({
  apiBase,
  accessToken,
}: {
  apiBase: string;
  accessToken: string;
}): Promise<string> => {
  if (!isSignInBase(apiBase)) {
    throw new PreconditionError(
      'BROWSERLESS_API_URL must be https://*.browserless.io or a localhost address.',
      'untrusted-api-url',
    );
  }
  const result = await signInJson<{
    data?: { account?: { apiKey?: unknown } | null };
  } | null>(
    `${apiBase}/graphql`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ query: '{ account { apiKey } }' }),
    },
    15_000,
    keyFetchFailed,
    'sign-in-key-fetch-failed',
  );
  const account = result?.data?.account;
  if (typeof account?.apiKey === 'string' && account.apiKey.trim())
    return account.apiKey;
  throw new ApiError(keyFetchFailed, 0, undefined, 'sign-in-key-fetch-failed');
};
