import type { Command } from 'commander';
import path from 'node:path';
import {
  AGENT_CLIENTS,
  clientLabel,
  detectClients,
  openCodeConfigDir,
  type AgentClient,
} from '../../agent-setup/clients.js';
import {
  installMcpServer,
  mcpConfigDeps,
} from '../../agent-setup/mcp-config.js';
import { installSkill } from '../../agent-setup/skill.js';
import { validateToken } from '../../api/auth.js';
import {
  resolveServer,
  resolveToken,
  type ServerOverrides,
} from '../../auth/store.js';
import { signInAndStoreKey } from '../../cli-utils/browser-sign-in.js';
import { addServerOverrideFlags } from '../../cli-utils/client.js';
import { buildPrompts } from '../../cli-utils/prompts.js';
import { PreconditionError, UsageError } from '../../errors.js';
import { mcpServerUrl } from '../../utils/browserless-hosts.js';

const removalHints = {
  'claude-code': 'claude mcp remove browserless -s user',
  codex: 'codex mcp remove browserless',
  cursor: 'delete mcpServers.browserless in ~/.cursor/mcp.json',
};

const nextSteps = {
  'claude-code': 'Open Claude Code and run /mcp to sign in to browserless.',
  codex:
    'Start Codex. If sign-in did not finish, run: codex mcp login browserless',
  cursor:
    'Open Cursor. It asks you to sign in the first time a Browserless tool runs.',
  opencode: 'Run: opencode mcp auth browserless',
};

const chooseClient = async (
  agent: string | undefined,
): Promise<AgentClient> => {
  const values = AGENT_CLIENTS.join('|');
  if (agent !== undefined) {
    const client = AGENT_CLIENTS.find((value) => value === agent);
    if (client) return client;
    throw new UsageError(
      `Unknown agent. Use --agent <${values}>.`,
      'unknown-agent',
    );
  }
  if (process.stdin.isTTY && process.stdout.isTTY) {
    const found = await detectClients();
    const choices = [
      ...found,
      ...AGENT_CLIENTS.filter((value) => !found.includes(value)),
    ];
    choices.forEach((choice, index) =>
      console.log(
        `${index + 1}. ${clientLabel(choice)}${found.includes(choice) ? ' (found)' : ''}`,
      ),
    );
    const { linePrivate } = buildPrompts([], async () => undefined);
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = await linePrivate('Choose 1-4: ');
      if (/^[1-4]$/.test(answer)) return choices[Number(answer) - 1]!;
    }
  }
  throw new UsageError(`Pass --agent <${values}>.`, 'missing-agent');
};

const action = async (
  opts: ServerOverrides & { agent?: string; browser?: boolean },
): Promise<void> => {
  const client = await chooseClient(opts.agent);
  const binary =
    client === 'claude-code'
      ? 'claude'
      : client === 'codex'
        ? 'codex'
        : undefined;
  if (
    binary &&
    (await mcpConfigDeps.run(binary, ['--version'], { inherit: false })) ===
      'not-found'
  ) {
    throw new PreconditionError(
      `${clientLabel(client)} (${binary}) was not found on PATH. Install it, then run this again.`,
      'client-not-installed',
    );
  }
  const url = mcpServerUrl();
  const server = await resolveServer(opts);
  const credential = await resolveToken({ server }).catch((err: unknown) => {
    if (err instanceof PreconditionError && err.code === 'no-token')
      return undefined;
    throw err;
  });
  if (
    credential &&
    (await validateToken({ server, token: credential.token }))
  ) {
    console.log('Already signed in to Browserless.');
  } else {
    if (credential?.source === 'env') {
      throw new PreconditionError(
        'BROWSERLESS_TOKEN was rejected. Unset it or replace it with a valid token before running setup again.',
        'invalid-token',
      );
    }
    await signInAndStoreKey({ server, openBrowser: opts.browser !== false });
  }
  if (client === 'codex' && opts.browser === false) {
    process.stderr.write(
      'Codex may open a browser to sign in to MCP separately.\n',
    );
  }
  const result = await installMcpServer(client, url);
  const label = clientLabel(client);
  if (result === 'added') {
    console.log(`Added the Browserless MCP server to ${label}.`);
  } else {
    const removalHint =
      client === 'opencode'
        ? `delete mcp.browserless in ${path.join(openCodeConfigDir(), 'opencode.json')}`
        : removalHints[client];
    console.log(
      `${label} already has an MCP server named "browserless", so it was left unchanged. To switch to the standard setup, remove it first (${removalHint}) and run this again.`,
    );
  }
  const { tag, dir } = await installSkill(client);
  console.log(`Installed the Browserless skill (${tag}) to ${dir}.`);
  if (result === 'added') console.log(nextSteps[client]);
};

export const registerInit = (parent: Command): void => {
  const cmd = parent
    .command('init')
    .description(
      'Set up a coding agent (Claude Code, Codex, Cursor, opencode) to use Browserless',
    )
    .option('--agent <client>', 'Coding agent to set up')
    .option(
      '--no-browser',
      'Print the CLI sign-in link instead of opening a browser; the coding client may still open one',
    );
  addServerOverrideFlags(cmd).action(action);
};
