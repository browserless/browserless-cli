import { Command } from 'commander';
import { resolveServer } from '../../auth/store.js';
import { validateToken } from '../../api/auth.js';
import {
  signInAndStoreKey,
  storeValidatedToken,
} from '../../cli-utils/browser-sign-in.js';
import { addServerOverrideFlags } from '../../cli-utils/client.js';
import { PreconditionError } from '../../errors.js';

const readFromStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf-8').trim();
};

interface Options {
  server?: string;
  region?: string;
  browser?: boolean;
}

const action = async (
  tokenArg: string | undefined,
  opts: Options,
): Promise<void> => {
  const server = await resolveServer({
    server: opts.server,
    region: opts.region,
  });
  const interactive = process.stdin.isTTY;
  let token = tokenArg?.trim();
  if (!token && !interactive) token = await readFromStdin();
  if (!token && (interactive || opts.browser === false)) {
    await signInAndStoreKey({ server, openBrowser: opts.browser !== false });
    return;
  }
  if (!token) {
    throw new PreconditionError('No token provided.', 'no-token');
  }

  const valid = await validateToken({ server, token });
  if (!valid) {
    throw new PreconditionError(
      `Token rejected by ${server} — double-check it and retry.`,
      'invalid-token',
    );
  }

  await storeValidatedToken(server, token);
};

export const registerAuthLogin = (parent: Command): void => {
  const cmd = parent
    .command('login [token]')
    .description(
      'Sign in with your browser, or store a token passed on stdin or as an argument (visible in shell history and the process list).',
    )
    .option(
      '--no-browser',
      'Print the sign-in link instead of opening a browser',
    );
  addServerOverrideFlags(cmd).action(action);
};
