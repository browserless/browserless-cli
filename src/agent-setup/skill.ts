import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApiError, errorCodeOf } from '../errors.js';
import { version } from '../version.js';
import { atomicWrite } from './atomic-write.js';
import { skillDir, type AgentClient } from './clients.js';

export const skillSource = {
  latestUrl: 'https://github.com/browserless/browserless-mcp/releases/latest',
  tagPrefix: 'https://github.com/browserless/browserless-mcp/releases/tag/',
  rawBase: 'https://raw.githubusercontent.com/browserless/browserless-mcp',
};

const maxBytes = 256 * 1024;
const reference = 'references/workflows.md';
const redirectStatuses = [301, 302, 303, 307, 308];

export async function installSkill(
  client: AgentClient,
  home = os.homedir(),
): Promise<{ tag: string; dir: string }> {
  try {
    const opts = {
      credentials: 'omit',
      headers: { 'User-Agent': `@browserless.io/cli/${version}` },
      signal: AbortSignal.timeout(15_000),
    } satisfies RequestInit;
    const latest = await fetch(skillSource.latestUrl, {
      ...opts,
      redirect: 'manual',
    });
    const location = latest.headers.get('location');
    await latest.body?.cancel();
    if (
      !redirectStatuses.includes(latest.status) ||
      !location?.startsWith(skillSource.tagPrefix)
    )
      throw downloadFailed();
    const tag = location.slice(skillSource.tagPrefix.length);
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw downloadFailed();

    const base = `${skillSource.rawBase}/${tag}/kiro/skills/browserless`;
    const skill = await downloadText(`${base}/SKILL.md`, opts);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skill);
    if (
      !frontmatter ||
      !/^name:[ \t]+browserless[ \t]*\r?$/m.test(frontmatter[1]) ||
      !/^description:[ \t]*[^\s][^\r\n]*$/m.test(frontmatter[1]) ||
      !skill.slice(frontmatter[0].length).includes(`](${reference})`)
    )
      throw downloadFailed();
    const workflows = await downloadText(`${base}/${reference}`, opts);
    if (!workflows.trim()) throw downloadFailed();

    const dir = skillDir(client, home);
    const referencePath = path.join(dir, reference);
    const previous = await fs.open(referencePath, 'r').then(
      async (file) => {
        try {
          return {
            mode: (await file.stat()).mode,
            contents: await file.readFile(),
          };
        } finally {
          await file.close();
        }
      },
      (err: unknown) => {
        if (errorCodeOf(err) !== 'ENOENT') throw err;
        return undefined;
      },
    );
    await atomicWrite(referencePath, workflows);
    try {
      await atomicWrite(path.join(dir, 'SKILL.md'), skill);
    } catch (err) {
      if (previous)
        await atomicWrite(referencePath, previous.contents, previous.mode);
      else await fs.rm(referencePath, { force: true });
      throw err;
    }
    return { tag, dir };
  } catch {
    throw downloadFailed();
  }
}

const downloadFailed = () =>
  new ApiError(
    'Could not install the Browserless skill. Your MCP registration is unchanged. It is safe to re-run setup after checking your network and skill directory permissions.',
    0,
    undefined,
    'skill-download-failed',
  );

async function downloadText(url: string, opts: RequestInit): Promise<string> {
  const response = await fetch(url, { ...opts, redirect: 'error' });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel();
    throw downloadFailed();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > maxBytes) throw downloadFailed();
      text += decoder.decode(value, { stream: true });
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }
}
