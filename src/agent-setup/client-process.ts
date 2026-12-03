import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
  type SpawnSyncReturns,
} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorCodeOf } from '../errors.js';
import { windowsSystemExe } from '../utils/windows-system-exe.js';

export type McpCommand = 'claude' | 'codex';
export const getArgs = ['mcp', 'get', 'browserless'];
export const versionArgs = ['--version'];
const addArgs = {
  claude: [
    'mcp',
    'add',
    '--transport',
    'http',
    '--scope',
    'user',
    'browserless',
  ],
  codex: ['mcp', 'add', 'browserless', '--url'],
};
export const registrationArgs = (cmd: McpCommand, url: string): string[] => [
  ...addArgs[cmd],
  url,
];

type SpawnResult = Pick<
  SpawnSyncReturns<string>,
  'status' | 'stderr' | 'error'
> &
  Partial<Pick<SpawnSyncReturns<string>, 'stdout'>>;
export const processDeps = {
  platform: process.platform,
  spawn: (
    cmd: string,
    args: string[],
    opts: SpawnSyncOptionsWithStringEncoding,
  ): SpawnResult => spawnSync(cmd, args, opts),
};

export async function runClient(
  cmd: McpCommand,
  args: string[],
  { inherit }: { inherit: boolean },
): Promise<{ code: number; stderr: string; stdout?: string } | 'not-found'> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key.toUpperCase() !== 'BROWSERLESS_TOKEN',
    ),
  );
  const options: SpawnSyncOptionsWithStringEncoding = {
    env,
    encoding: 'utf8',
    stdio: [
      inherit ? 'inherit' : 'ignore',
      inherit ? 'inherit' : 'pipe',
      'pipe',
    ],
    timeout: inherit ? undefined : 15_000,
  };
  const executable =
    processDeps.platform === 'win32' ? await windowsClientPath(cmd, env) : cmd;
  if (!executable) return 'not-found';
  let result: SpawnResult;
  if (executable.endsWith('.cmd')) {
    const url = args.at(-1) ?? '';
    const sameArgs = (expected: string[]) =>
      expected.length === args.length &&
      expected.every((arg, i) => arg === args[i]);
    const safeUrl = url.length > 0 && !/[^A-Za-z0-9:/._?=-]/.test(url);
    if (
      !sameArgs(getArgs) &&
      !sameArgs(versionArgs) &&
      !(safeUrl && sameArgs(registrationArgs(cmd, url)))
    ) {
      throw new Error(
        'This agent command cannot be safely run through a Windows shim.',
      );
    }
    // Use an already-resolved PATH entry, not cmd.exe's current-directory
    // search. Expand the quoted path once, with delayed expansion disabled.
    result = processDeps.spawn(
      windowsSystemExe('cmd.exe'),
      [
        '/d',
        '/v:off',
        '/s',
        '/c',
        `""%BROWSERLESS_AGENT_SETUP_SHIM%" ${args.join(' ')}"`,
      ],
      {
        ...options,
        env: { ...env, BROWSERLESS_AGENT_SETUP_SHIM: executable },
        windowsVerbatimArguments: true,
      },
    );
  } else {
    result = processDeps.spawn(executable, args, options);
    if (errorCodeOf(result.error) === 'ENOENT') return 'not-found';
  }
  if (result.error || result.status === null)
    throw new Error('Could not run the agent CLI.');
  return {
    code: result.status,
    stderr: result.stderr ?? '',
    ...(result.stdout ? { stdout: result.stdout } : {}),
  };
}

export const mcpConfigDeps = { run: runClient };

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
}

async function windowsClientPath(
  cmd: McpCommand,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  let shim: string | undefined;
  for (const dir of (envValue(env, 'PATH') ?? '').split(';')) {
    const unquoted = dir.replace(/^"(.*)"$/, '$1');
    if (
      !path.isAbsolute(unquoted) ||
      (path.sep === '\\' && path.parse(unquoted).root.length === 1)
    )
      continue;
    for (const ext of ['com', 'exe', 'cmd']) {
      if (ext === 'cmd' && shim) continue;
      const file = path.join(unquoted, `${cmd}.${ext}`);
      try {
        if (!(await fs.stat(file)).isFile()) continue;
        if (ext !== 'cmd') return file;
        shim = file;
      } catch (err) {
        if (
          !['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(
            errorCodeOf(err) ?? '',
          )
        )
          throw err;
      }
    }
  }
  return shim;
}
