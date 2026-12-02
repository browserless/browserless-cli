import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorCodeOf } from '../errors.js';

export async function atomicWrite(
  file: string,
  contents: string | Buffer,
  mode?: number,
  canReplace?: () => Promise<boolean>,
  owner?: { uid: number; gid: number },
): Promise<boolean> {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const pending = path.join(dir, `.browserless-setup-${randomUUID()}`);
  const handle = await fs.open(pending, 'wx', 0o600);
  let committed = false;
  try {
    try {
      await handle.writeFile(contents);
      if (owner && process.platform !== 'win32') {
        const { uid, gid } = await handle.stat();
        if (owner.uid !== uid || owner.gid !== gid) {
          await handle.chown(owner.uid, owner.gid).catch((err: unknown) => {
            if (!['EPERM', 'EACCES'].includes(errorCodeOf(err) ?? ''))
              throw err;
          });
        }
      }
    } finally {
      await handle.close();
    }
    if (mode !== undefined) await fs.chmod(pending, mode & 0o777);
    if (canReplace && !(await canReplace())) return false;
    await fs.rename(pending, file);
    committed = true;
    return true;
  } finally {
    if (!committed) await fs.rm(pending, { force: true });
  }
}
