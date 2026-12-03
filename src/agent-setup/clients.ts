import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  versionArgs,
  mcpConfigDeps,
  type McpCommand,
} from './client-process.js';

export const AGENT_CLIENTS = [
  'claude-code',
  'codex',
  'cursor',
  'opencode',
] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];

const labels = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  opencode: 'OpenCode',
};
export const clientLabel = (client: AgentClient): string => labels[client];

const skillRoots = {
  'claude-code': '.claude',
  codex: '.agents',
  cursor: '.cursor',
};
export const openCodeConfigDir = (home = os.homedir()): string =>
  process.env.OPENCODE_CONFIG_DIR ||
  path.join(
    process.env.XDG_CONFIG_HOME || path.join(home, '.config'),
    'opencode',
  );

export const skillDir = (client: AgentClient, home = os.homedir()): string =>
  path.join(
    client === 'opencode'
      ? openCodeConfigDir(home)
      : client === 'claude-code' && process.env.CLAUDE_CONFIG_DIR
        ? process.env.CLAUDE_CONFIG_DIR
        : path.join(home, skillRoots[client]),
    'skills',
    'browserless',
  );

export const cliClients = {
  'claude-code': 'claude',
  codex: 'codex',
} satisfies Record<string, McpCommand>;

export async function detectClients(
  home = os.homedir(),
): Promise<AgentClient[]> {
  const installed = await Promise.all(
    AGENT_CLIENTS.map(async (client) => {
      if (client === 'claude-code' || client === 'codex') {
        const result = await mcpConfigDeps
          .run(cliClients[client], versionArgs, { inherit: false })
          .catch(() => 'not-found' as const);
        return result !== 'not-found' && result.code === 0;
      }
      return (
        (
          await fs
            .stat(
              client === 'opencode'
                ? openCodeConfigDir(home)
                : path.join(home, skillRoots[client]),
            )
            .catch(() => null)
        )?.isDirectory() ?? false
      );
    }),
  );
  return AGENT_CLIENTS.filter((_, i) => installed[i]);
}
