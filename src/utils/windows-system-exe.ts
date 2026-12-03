import { win32 } from 'node:path';

/** Resolve Windows system tools without invoking executable search. */
export function windowsSystemExe(
  exe: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const root = env.SystemRoot ?? '';
  return win32.join(
    win32.isAbsolute(root) && win32.parse(root).root.length > 1
      ? root
      : 'C:\\Windows',
    'System32',
    exe,
  );
}
