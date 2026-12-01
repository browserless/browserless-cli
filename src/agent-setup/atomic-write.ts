import fs from 'node:fs/promises';
import path from 'node:path';

export async function atomicWrite(
  file: string,
  contents: string | Buffer,
  mode?: number,
  canReplace?: () => Promise<boolean>,
): Promise<boolean> {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const staging = await fs.mkdtemp(path.join(dir, '.browserless-setup-'));
  const pending = path.join(staging, path.basename(file));
  try {
    await fs.writeFile(pending, contents, { mode: 0o600 });
    if (mode !== undefined) await fs.chmod(pending, mode & 0o777);
    if (canReplace && !(await canReplace())) return false;
    await fs.rename(pending, file);
    return true;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
