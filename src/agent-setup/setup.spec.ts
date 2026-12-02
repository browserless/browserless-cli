import { expect } from 'chai';
import fs from 'node:fs/promises';
import path from 'node:path';
import sinon from 'sinon';
import { signInAndStoreKey } from '../cli-utils/browser-sign-in.js';
import { setupTempHome, type TempHome } from '../test-helpers/temp-home.js';
import {
  AGENT_CLIENTS,
  clientLabel,
  detectClients,
  skillDir,
} from './clients.js';
import { configWriter, installMcpServer, mcpConfigDeps } from './mcp-config.js';
import { installSkill, skillSource } from './skill.js';

const endpoint = 'https://mcp.browserless.io/mcp';
const location =
  'https://github.com/browserless/browserless-mcp/releases/tag/v1.2.3';
const raw =
  'https://raw.githubusercontent.com/browserless/browserless-mcp/v1.2.3/kiro/skills/browserless';
const skill =
  '---\nname: browserless\ndescription: Example skill\n---\n[Workflows](references/workflows.md)\n';

describe('agent setup helpers', () => {
  let home: TempHome;
  beforeEach(async () => {
    home = await setupTempHome();
    sinon.stub(process, 'env').value({
      ...process.env,
      CLAUDE_CONFIG_DIR: undefined,
      BROWSERLESS_MCP_URL: undefined,
      OPENCODE_CONFIG_DIR: undefined,
      XDG_CONFIG_HOME: undefined,
    });
  });
  afterEach(async () => {
    sinon.restore();
    await home.cleanup();
  });

  it('maps the supported clients to their own skill directories and detects local client state', async () => {
    const run = sinon.stub(mcpConfigDeps, 'run');
    run
      .withArgs('claude', ['--version'], { inherit: false })
      .resolves({ code: 0, stderr: '' });
    run
      .withArgs('codex', ['--version'], { inherit: false })
      .resolves({ code: 1, stderr: '' });
    await fs.mkdir(path.join(home.path, '.cursor'));
    await fs.mkdir(path.join(home.path, '.config/opencode'), {
      recursive: true,
    });
    expect(await detectClients()).to.deep.equal([
      'claude-code',
      'cursor',
      'opencode',
    ]);
    expect(
      AGENT_CLIENTS.map((client) => [clientLabel(client), skillDir(client)]),
    ).to.deep.equal([
      ['Claude Code', path.join(home.path, '.claude/skills/browserless')],
      ['Codex', path.join(home.path, '.agents/skills/browserless')],
      ['Cursor', path.join(home.path, '.cursor/skills/browserless')],
      ['OpenCode', path.join(home.path, '.config/opencode/skills/browserless')],
    ]);
  });

  it('classifies equivalent cloud URLs without accepting a non-root endpoint', async () => {
    process.env.BROWSERLESS_API_URL = 'https://example.com';
    await expectError(
      signInAndStoreKey({
        server: 'HTTPS://PRODUCTION-SFO.BROWSERLESS.IO:443/',
        openBrowser: false,
      }),
      'untrusted-api-url',
      /BROWSERLESS_API_URL/,
    );
    await expectError(
      signInAndStoreKey({
        server: 'https://production-sfo.browserless.io/custom',
        openBrowser: false,
      }),
      'browser-login-unsupported-server',
      /self-hosted/,
    );
  });

  it('uses the configured Claude directory for personal skills', () => {
    const custom = path.join(home.path, 'claude-custom');
    process.env.CLAUDE_CONFIG_DIR = custom;
    expect(skillDir('claude-code', home.path)).to.equal(
      path.join(custom, 'skills/browserless'),
    );
  });

  for (const [scope, file] of [
    ['Project config (shared via .mcp.json)', '.mcp.json'],
    ['Local config (private to you in this project)', '.claude.json'],
  ]) {
    it(`warns without adding a shadowed Claude registration for ${scope}`, async () => {
      const run = sinon.stub(mcpConfigDeps, 'run').resolves({
        code: 0,
        stderr: '',
        stdout: `browserless:\n  Scope: ${scope}\n`,
      });
      const stderr = sinon.stub(process.stderr, 'write');
      expect(await installMcpServer('claude-code', endpoint)).to.equal(
        'already-configured',
      );
      expect(String(stderr.firstCall?.args[0]))
        .to.include(file)
        .and.include('shadows');
      expect(run.calledOnce).to.equal(true);
    });
  }

  it('registers Claude only after a lookup and inherits interactive input for the add', async () => {
    const run = sinon.stub(mcpConfigDeps, 'run');
    run.onFirstCall().resolves({ code: 1, stderr: 'not registered' });
    run.onSecondCall().resolves({ code: 0, stderr: '' });
    expect(await installMcpServer('claude-code', endpoint, home.path)).to.equal(
      'added',
    );
    expect(run.args).to.deep.equal([
      ['claude', ['mcp', 'get', 'browserless'], { inherit: false }],
      [
        'claude',
        [
          'mcp',
          'add',
          '--transport',
          'http',
          '--scope',
          'user',
          'browserless',
          endpoint,
        ],
        { inherit: true },
      ],
    ]);
  });

  it('does not add an existing Codex entry', async () => {
    const run = sinon
      .stub(mcpConfigDeps, 'run')
      .resolves({ code: 0, stderr: '' });
    expect(await installMcpServer('codex', endpoint, home.path)).to.equal(
      'already-configured',
    );
    expect(run.args).to.deep.equal([
      ['codex', ['mcp', 'get', 'browserless'], { inherit: false }],
    ]);
  });

  it('reports a registered Codex entry after failed authentication without echoing stderr', async () => {
    const run = sinon.stub(mcpConfigDeps, 'run');
    run.onFirstCall().resolves({ code: 1, stderr: '' });
    run.onSecondCall().resolves({ code: 1, stderr: 'secret-child-output' });
    run.onThirdCall().resolves({ code: 0, stderr: '' });
    const stderr = sinon.stub(process.stderr, 'write');
    const result = await installMcpServer('codex', endpoint, home.path);
    stderr.restore();
    expect(result).to.equal('added');
    expect(run.secondCall.args).to.deep.equal([
      'codex',
      ['mcp', 'add', 'browserless', '--url', endpoint],
      { inherit: true },
    ]);
    expect(String(stderr.firstCall.args[0]))
      .to.match(/finish.*login/i)
      .and.not.include('secret-child-output');
  });

  for (const code of [130, 0xc000013a, -1073741510]) {
    it(`does not treat interrupted registration (exit ${code}) as success`, async () => {
      const run = sinon.stub(mcpConfigDeps, 'run');
      run.onFirstCall().resolves({ code: 1, stderr: '' });
      run.onSecondCall().resolves({ code, stderr: '' });
      run.onThirdCall().resolves({ code: 0, stderr: '' });
      await expectError(
        installMcpServer('codex', endpoint),
        'client-config-failed',
        /interrupt/i,
      );
      expect(run.callCount).to.equal(2);
    });
  }

  it('merges Cursor settings without changing file or folder modes and leaves an existing entry untouched', async () => {
    const dir = path.join(home.path, '.cursor');
    const file = path.join(dir, 'mcp.json');
    await fs.mkdir(dir, { mode: 0o750 });
    await fs.writeFile(
      file,
      '{"other":true,"mcpServers":{"custom":{"command":"example"}}}',
      { mode: 0o640 },
    );
    if (process.platform !== 'win32') {
      await fs.chmod(dir, 0o750);
      await fs.chmod(file, 0o640);
    }
    expect(await installMcpServer('cursor', endpoint, home.path)).to.equal(
      'added',
    );
    const config = await fs.readFile(file, 'utf8');
    expect(JSON.parse(config)).to.deep.equal({
      other: true,
      mcpServers: {
        custom: { command: 'example' },
        browserless: { url: endpoint },
      },
    });
    expect(
      await installMcpServer('cursor', 'https://different.example', home.path),
    ).to.equal('already-configured');
    expect(await fs.readFile(file, 'utf8')).to.equal(config);
    if (process.platform !== 'win32') {
      expect((await fs.stat(dir)).mode & 0o777).to.equal(0o750);
      expect((await fs.stat(file)).mode & 0o777).to.equal(0o640);
    }
  });

  for (const [client, filename, key] of [
    ['cursor', '.cursor/mcp.json', 'mcpServers'],
    ['opencode', '.config/opencode/opencode.json', 'mcp'],
  ] as const) {
    it(`keeps mode 0600 when replacing ${client} settings`, async function () {
      if (process.platform === 'win32') this.skip();
      const file = path.join(home.path, filename);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '{}', { mode: 0o600 });
      await fs.chmod(file, 0o600);
      const before = await fs.stat(file);
      expect(await installMcpServer(client, endpoint, home.path)).to.equal(
        'added',
      );
      const after = await fs.stat(file);
      expect(after.mode & 0o777).to.equal(0o600);
      expect([after.uid, after.gid]).to.deep.equal([before.uid, before.gid]);
    });

    it(`prints the close-app hint only when editing existing ${client} settings`, async () => {
      const file = path.join(home.path, filename);
      const stderr = sinon.stub(process.stderr, 'write');
      const hint = `Close ${clientLabel(client)}`;
      const hints = () =>
        stderr.args.filter(([line]) => String(line).includes(hint));
      expect(await installMcpServer(client, endpoint, home.path)).to.equal(
        'added',
      );
      expect(hints()).to.have.lengthOf(0);
      expect(await installMcpServer(client, endpoint, home.path)).to.equal(
        'already-configured',
      );
      expect(hints()).to.have.lengthOf(0);
      await fs.writeFile(file, '{}');
      expect(await installMcpServer(client, endpoint, home.path)).to.equal(
        'added',
      );
      expect(hints()).to.have.lengthOf(1);
    });

    for (const edits of [1, 2]) {
      it(`preserves ${edits} intervening ${client} config edits`, async () => {
        const file = path.join(home.path, filename);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, '{"setting":0}');
        const write = configWriter.atomicWrite;
        let changes = 0;
        sinon.stub(configWriter, 'atomicWrite').callsFake(async (...args) => {
          if (changes < edits)
            await fs.writeFile(file, JSON.stringify({ setting: ++changes }));
          return write(...args);
        });
        const install = installMcpServer(client, endpoint, home.path);
        if (edits === 2) {
          const err = await expectError(
            install,
            'client-config-failed',
            /changed/i,
          );
          expect(err.message).to.include(file);
          expect(JSON.parse(await fs.readFile(file, 'utf8'))).to.deep.equal({
            setting: 2,
          });
        } else {
          expect(await install).to.equal('added');
          expect(JSON.parse(await fs.readFile(file, 'utf8'))).to.deep.equal({
            setting: 1,
            [key]: {
              browserless:
                client === 'cursor'
                  ? { url: endpoint }
                  : { type: 'remote', url: endpoint },
            },
          });
        }
      });
    }
  }

  it('creates OpenCode config with schema but refuses to edit it when a JSONC sibling exists', async () => {
    const file = path.join(home.path, '.config/opencode/opencode.json');
    expect(await installMcpServer('opencode', endpoint, home.path)).to.equal(
      'added',
    );
    const config = await fs.readFile(file, 'utf8');
    expect(JSON.parse(config)).to.deep.equal({
      $schema: 'https://opencode.ai/config.json',
      mcp: { browserless: { type: 'remote', url: endpoint } },
    });
    await fs.writeFile(`${file}c`, '// user settings');
    const error = await expectError(
      installMcpServer('opencode', endpoint, home.path),
      'client-config-unparseable',
      /"type":"remote"/,
    );
    expect(error.message).to.include(JSON.stringify(endpoint));
    expect(await fs.readFile(file, 'utf8')).to.equal(config);
  });

  it('uses the relocated OpenCode directory for MCP configuration and skills', async () => {
    const xdg = path.join(home.path, 'xdg');
    process.env.XDG_CONFIG_HOME = xdg;
    const xdgRoot = path.join(xdg, 'opencode');
    expect(await installMcpServer('opencode', endpoint, home.path)).to.equal(
      'added',
    );
    expect(
      await fs.readFile(path.join(xdgRoot, 'opencode.json'), 'utf8'),
    ).to.include(endpoint);
    expect(skillDir('opencode', home.path)).to.equal(
      path.join(xdgRoot, 'skills/browserless'),
    );

    const custom = path.join(home.path, 'custom');
    process.env.OPENCODE_CONFIG_DIR = custom;
    expect(await installMcpServer('opencode', endpoint, home.path)).to.equal(
      'added',
    );
    expect(
      await fs.readFile(path.join(custom, 'opencode.json'), 'utf8'),
    ).to.include(endpoint);
    expect(skillDir('opencode', home.path)).to.equal(
      path.join(custom, 'skills/browserless'),
    );
  });

  for (const invalid of [
    '[]',
    '{"mcpServers":null}',
    '{"mcpServers":[]}',
    '{secret-json-contents',
  ]) {
    it(`refuses malformed Cursor settings (${invalid}) without replacing or exposing them`, async () => {
      const file = path.join(home.path, '.cursor/mcp.json');
      await fs.mkdir(path.dirname(file));
      await fs.writeFile(file, invalid);
      await expectError(
        installMcpServer('cursor', endpoint, home.path),
        'client-config-unparseable',
        /"browserless"/,
      );
      expect(await fs.readFile(file, 'utf8')).to.equal(invalid);
    });
  }

  it('downloads both canonical files from the pinned release and preserves unrelated skill files', async () => {
    const dir = path.join(home.path, '.agents/skills/browserless');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'LOCAL.md'), 'keep');
    const fetch = mockDownload(new Response('# Workflows'));
    expect(await installSkill('codex')).to.deep.equal({ tag: 'v1.2.3', dir });
    expect(
      fetch.args.map(([url, opts]) => [url, opts?.redirect, opts?.credentials]),
    ).to.deep.equal([
      [
        'https://github.com/browserless/browserless-mcp/releases/latest',
        'manual',
        'omit',
      ],
      [`${raw}/SKILL.md`, 'error', 'omit'],
      [`${raw}/references/workflows.md`, 'error', 'omit'],
    ]);
    expect(
      new Headers(fetch.firstCall.args[1]?.headers).get('user-agent'),
    ).to.match(/^@browserless.io\/cli\/\d/);
    expect(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8')).to.equal(
      skill,
    );
    expect(
      await fs.readFile(path.join(dir, 'references/workflows.md'), 'utf8'),
    ).to.equal('# Workflows');
    expect(await fs.readFile(path.join(dir, 'LOCAL.md'), 'utf8')).to.equal(
      'keep',
    );
  });

  for (const [name, badLocation, status] of [
    ['foreign redirect', 'https://example.com/v1.2.3', 302],
    ['non-semver redirect', `${location}?query=secret-json-contents`, 302],
    ['non-redirect 3xx', location, 304],
  ] as const) {
    it(`refuses ${name} before fetching raw files`, async () => {
      const fetch = sinon
        .stub(globalThis, 'fetch')
        .resolves(
          new Response(null, { status, headers: { location: badLocation } }),
        );
      await expectError(
        installSkill('codex', home.path),
        'skill-download-failed',
        /MCP.*unchanged.*safe.*re-run/i,
        5,
      );
      expect(fetch.callCount).to.equal(1);
    });
  }

  it('restores the previous reference when the skill entry cannot be replaced', async () => {
    const dir = skillDir('codex', home.path);
    const entry = path.join(dir, 'SKILL.md');
    const reference = path.join(dir, 'references/workflows.md');
    await fs.mkdir(entry, { recursive: true });
    await fs.mkdir(path.dirname(reference));
    await fs.writeFile(reference, 'old workflows');
    mockDownload(new Response('new workflows'));

    await expectError(
      installSkill('codex', home.path),
      'skill-download-failed',
      /re-run/i,
      5,
    );
    expect(await fs.readFile(reference, 'utf8')).to.equal('old workflows');
    expect((await fs.stat(entry)).isDirectory()).to.equal(true);
  });

  it('keeps the old skill pair when the entry directory is read-only', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) this.skip();
    const dir = skillDir('codex', home.path);
    const entry = path.join(dir, 'SKILL.md');
    const reference = path.join(dir, 'references/workflows.md');
    await fs.mkdir(path.dirname(reference), { recursive: true });
    await fs.writeFile(entry, 'old skill');
    await fs.writeFile(reference, 'old workflows');
    mockDownload(new Response('new workflows'));
    await fs.chmod(dir, 0o500);
    try {
      await expectError(
        installSkill('codex', home.path),
        'skill-download-failed',
        /re-run/i,
        5,
      );
      expect(await fs.readFile(entry, 'utf8')).to.equal('old skill');
      expect(await fs.readFile(reference, 'utf8')).to.equal('old workflows');
    } finally {
      await fs.chmod(dir, 0o700);
    }
  });

  for (const [name, workflows] of [
    ['oversized', () => new Response(new Uint8Array(256 * 1024 + 1))],
    ['invalid UTF-8', () => new Response(new Uint8Array([0xff]))],
    ['blank', () => new Response('  \n')],
  ] as const) {
    it(`does not replace an existing skill when workflows are ${name}`, async () => {
      const dir = path.join(home.path, '.cursor/skills/browserless');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'SKILL.md'), 'old');
      mockDownload(workflows());
      await expectError(
        installSkill('cursor', home.path),
        'skill-download-failed',
        /re-run/i,
        5,
      );
      expect(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8')).to.equal(
        'old',
      );
    });
  }
});

function mockDownload(workflows: Response) {
  const fetch = sinon.stub(globalThis, 'fetch');
  fetch
    .withArgs(skillSource.latestUrl)
    .resolves(new Response(null, { status: 302, headers: { location } }));
  fetch.withArgs(`${raw}/SKILL.md`).resolves(new Response(skill));
  fetch.withArgs(`${raw}/references/workflows.md`).resolves(workflows);
  return fetch;
}

async function expectError(
  operation: Promise<unknown>,
  code: string,
  hint: RegExp,
  exitCode = 3,
) {
  const error = await operation.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).to.include({ code, exitCode });
  expect((error as Error).message)
    .to.match(hint)
    .and.not.include('secret-json-contents');
  return error as Error;
}
