import { expect } from 'chai';
import fs from 'node:fs/promises';
import path from 'node:path';
import sinon from 'sinon';
import { setupTempHome } from '../test-helpers/temp-home.js';
import { runClient, processDeps } from './client-process.js';

describe('agent setup child process', () => {
  afterEach(() => sinon.restore());

  it('does not use a shell or forward Browserless token variables', async () => {
    sinon.stub(processDeps, 'platform').value('linux');
    const spawn = sinon
      .stub(processDeps, 'spawn')
      .returns({ status: 0, stderr: '' });
    const oldToken = process.env.BROWSERLESS_TOKEN;
    process.env.BROWSERLESS_TOKEN = 'do-not-forward';
    try {
      await runClient('claude', ['mcp', 'get', 'browserless'], {
        inherit: false,
      });
      const options = spawn.firstCall.args[2];
      expect(options?.shell ?? false).to.equal(false);
      expect(options?.env).not.to.have.property('BROWSERLESS_TOKEN');
    } finally {
      if (oldToken === undefined) delete process.env.BROWSERLESS_TOKEN;
      else process.env.BROWSERLESS_TOKEN = oldToken;
    }
  });

  it('launches Windows clients by absolute PATH filename and never launches a missing client', async () => {
    const home = await setupTempHome();
    const oldPath = process.env.PATH;
    process.env.PATH = `.;relative;"${home.path}"`;
    try {
      sinon.stub(processDeps, 'platform').value('win32');
      const spawn = sinon
        .stub(processDeps, 'spawn')
        .returns({ status: 0, stderr: '' });
      for (const file of ['claude.com', 'claude.exe', 'codex.exe']) {
        await fs.writeFile(path.join(home.path, file), '');
      }
      await runClient('claude', ['--version'], { inherit: false });
      await runClient('codex', ['--version'], { inherit: false });
      expect(spawn.args.map(([cmd]) => cmd)).to.deep.equal([
        path.join(home.path, 'claude.com'),
        path.join(home.path, 'codex.exe'),
      ]);
      expect(spawn.firstCall.args[2].cwd).to.equal(undefined);
      await fs.unlink(path.join(home.path, 'codex.exe'));
      expect(
        await runClient('codex', ['--version'], { inherit: false }),
      ).to.equal('not-found');
      expect(spawn.callCount).to.equal(2);
    } finally {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      await home.cleanup();
    }
  });

  it('launches a Windows .cmd shim through an absolute shell only for allowed arguments', async () => {
    const home = await setupTempHome();
    const oldPath = process.env.PATH;
    const denied = path.join(home.path, 'denied');
    process.env.PATH = `${home.path};${denied}`;
    try {
      const shim = path.join(home.path, 'codex.cmd');
      await fs.writeFile(shim, '');
      sinon
        .stub(fs, 'stat')
        .callThrough()
        .withArgs(path.join(denied, 'codex.com'))
        .rejects(Object.assign(new Error(), { code: 'EACCES' }));
      sinon.stub(processDeps, 'platform').value('win32');
      const spawn = sinon.stub(processDeps, 'spawn');
      spawn.returns({ status: 0, stderr: 'private' });
      const args = [
        'mcp',
        'add',
        'browserless',
        '--url',
        'https://example.com/mcp?mode=test',
      ];
      expect(await runClient('codex', args, { inherit: true })).to.deep.equal({
        code: 0,
        stderr: 'private',
      });
      expect(spawn.callCount).to.equal(1);
      expect(path.win32.isAbsolute(spawn.firstCall.args[0])).to.be.true;
      expect(spawn.firstCall.args[1]).to.deep.equal([
        '/d',
        '/v:off',
        '/s',
        '/c',
        `""%BROWSERLESS_AGENT_SETUP_SHIM%" ${args.join(' ')}"`,
      ]);
      expect(
        spawn.firstCall.args[2]?.env?.BROWSERLESS_AGENT_SETUP_SHIM,
      ).to.equal(shim);
      expect(spawn.firstCall.args[2]?.stdio).to.deep.equal([
        'inherit',
        'inherit',
        'pipe',
      ]);

      for (const unsafe of [
        [...args.slice(0, -1), 'https://example.com/?x=1&echo'],
        [...args.slice(0, -1), 'https://example.com/\n'],
        ['mcp', 'remove', 'browserless'],
      ]) {
        spawn.resetHistory();
        const error = await runClient('codex', unsafe, {
          inherit: true,
        }).catch((err: unknown) => err);
        expect(error).to.be.instanceOf(Error);
        expect(spawn.callCount).to.equal(0);
      }
    } finally {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      await home.cleanup();
    }
  });
});
