import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { errorCodeOf, PreconditionError } from '../errors.js';
import { atomicWrite } from './atomic-write.js';
import { getArgs, mcpConfigDeps, registrationArgs } from './client-process.js';
import {
  cliClients,
  clientLabel,
  openCodeConfigDir,
  type AgentClient,
} from './clients.js';

export { mcpConfigDeps };
export const configWriter = { atomicWrite };

type Result = 'added' | 'already-configured';
const fileClients = {
  cursor: { file: '.cursor/mcp.json', key: 'mcpServers', entry: {} },
  opencode: {
    file: 'opencode.json',
    key: 'mcp',
    entry: { type: 'remote' },
  },
};

/** The caller supplies a validated, credential-free MCP URL. */
export async function installMcpServer(
  client: AgentClient,
  url: string,
  home = os.homedir(),
): Promise<Result> {
  try {
    if (client === 'cursor' || client === 'opencode')
      return await mergeConfig(client, url, home);
    const cmd = cliClients[client];
    const run = async (args: string[], inherit: boolean) => {
      const result = await mcpConfigDeps.run(cmd, args, { inherit });
      // Windows can report STATUS_CONTROL_C_EXIT as either a signed or unsigned value.
      if (
        result !== 'not-found' &&
        (result.code === 130 || result.code >>> 0 === 0xc000013a)
      ) {
        throw new PreconditionError(
          `Browserless setup for ${clientLabel(client)} was interrupted. Re-run setup to continue.`,
          'client-config-failed',
        );
      }
      return result;
    };
    const get = () => run(getArgs, false);
    const existing = await get();
    if (existing === 'not-found') {
      throw new PreconditionError(
        `Install ${clientLabel(client)} and make its CLI available on PATH, then re-run setup.`,
        'client-not-installed',
      );
    }
    if (existing.code === 0) {
      if (cmd === 'claude') {
        const scope = /^[\t ]*Scope:[\t ]+(Project|Local) config\b/im
          .exec(existing.stdout ?? '')?.[1]
          ?.toLowerCase();
        if (scope) {
          const file = scope === 'project' ? '.mcp.json' : '.claude.json';
          process.stderr.write(
            `The Claude Code ${scope} Browserless entry in ${file} shadows a user-level registration. Setup left it unchanged.\n`,
          );
        }
      }
      return 'already-configured';
    }

    const added = await run(registrationArgs(cmd, url), true);
    if (added !== 'not-found' && added.code === 0) return 'added';
    const checked = await get();
    if (checked !== 'not-found' && checked.code === 0) {
      process.stderr.write(
        `Browserless was registered. Open ${clientLabel(client)} to finish Browserless login.\n`,
      );
      return 'added';
    }
    throw configFailed(client);
  } catch (err) {
    if (err instanceof PreconditionError) throw err;
    throw configFailed(client);
  }
}

const configFailed = (client: AgentClient) =>
  new PreconditionError(
    `Could not configure Browserless for ${clientLabel(client)}. Check the client configuration and re-run setup.`,
    'client-config-failed',
  );

async function mergeConfig(
  client: keyof typeof fileClients,
  url: string,
  home: string,
): Promise<Result> {
  const { file, key, entry } = fileClients[client];
  const target = path.join(
    client === 'opencode' ? openCodeConfigDir(home) : home,
    file,
  );
  const unparseable = (manualFile = target) =>
    new PreconditionError(
      `Cannot safely merge ${manualFile}. Add the following entry to its "${key}" object: ${JSON.stringify({ browserless: { ...entry, url } })}`,
      'client-config-unparseable',
    );
  const snapshot = async () => {
    if (client === 'opencode' && (await statIfPresent(`${target}c`)))
      throw unparseable(`${target}c`);
    const stat = await statIfPresent(target);
    if (stat && !stat.isFile()) throw unparseable();
    try {
      if (stat) return { stat, contents: await fs.readFile(target) };
    } catch (err) {
      if (errorCodeOf(err) !== 'ENOENT') throw err;
    }
    return undefined;
  };

  let warned = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const original = await snapshot();
    let config: unknown =
      client === 'opencode'
        ? { $schema: 'https://opencode.ai/config.json' }
        : {};
    if (original) {
      try {
        config = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(original.contents),
        );
      } catch {
        throw unparseable();
      }
    }
    if (!isObject(config)) throw unparseable();
    const entries = Object.hasOwn(config, key) ? config[key] : {};
    if (!isObject(entries)) throw unparseable();
    if (Object.hasOwn(entries, 'browserless')) return 'already-configured';
    const updated = {
      ...config,
      [key]: { ...entries, browserless: { ...entry, url } },
    };
    if (original && !warned) {
      process.stderr.write(
        `Close ${clientLabel(client)} before running browserless init to avoid overwriting a concurrent config save.\n`,
      );
      warned = true;
    }
    const written = await configWriter.atomicWrite(
      target,
      `${JSON.stringify(updated, null, 2)}\n`,
      original?.stat.mode,
      async () => {
        const current = await snapshot();
        if (!original || !current) return original === current;
        return (
          original.stat.mode === current.stat.mode &&
          original.stat.uid === current.stat.uid &&
          original.stat.gid === current.stat.gid &&
          original.contents.equals(current.contents)
        );
      },
      original?.stat,
    );
    if (written) return 'added';
  }
  throw new PreconditionError(
    `${target} changed during Browserless setup. Close the client and re-run setup.`,
    'client-config-failed',
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function statIfPresent(file: string) {
  try {
    return await fs.lstat(file);
  } catch (err) {
    if (errorCodeOf(err) !== 'ENOENT') throw err;
    return undefined;
  }
}
