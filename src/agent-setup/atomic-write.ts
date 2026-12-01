import fs from 'node:fs/promises';
import path from 'node:path';

export async function atomicWrite(
  file: string,
  text: string,
  mode?: number,
): Promise<void> {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const staging = await fs.mkdtemp(path.join(dir, '.browserless-setup-'));
  const pending = path.join(staging, path.basename(file));
  try {
    await fs.writeFile(pending, text, { mode: 0o600 });
    if (mode !== undefined) await fs.chmod(pending, mode & 0o777);
    await fs.rename(pending, file);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
