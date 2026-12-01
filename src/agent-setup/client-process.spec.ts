import { expect } from 'chai';
import fs from 'node:fs/promises';
import path from 'node:path';
import sinon from 'sinon';
import { setupTempHome } from '../test-helpers/temp-home.js';
import { runClient, processDeps } from './client-process.js';

describe('agent setup child process', () => {
  afterEach(() => sinon.restore());

  it('does not use a shell or forward Browserless token variables', async () => {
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

  for (const code of ['EINVAL', 'ENOENT']) {
    it(`runs a fixed Windows .cmd shim following ${code}, but never shells out for unsafe arguments`, async () => {
      const home = await setupTempHome();
      const oldPath = process.env.PATH;
      process.env.PATH = home.path;
      try {
        const shim = path.join(home.path, 'codex.cmd');
        await fs.writeFile(shim, '');
        sinon.stub(processDeps, 'platform').value('win32');
        const spawn = sinon.stub(processDeps, 'spawn');
        spawn.onFirstCall().returns({
          status: null,
          stderr: '',
          error: Object.assign(new Error(), { code }),
        });
        spawn.onSecondCall().returns({ status: 0, stderr: 'private' });
        const args = [
          'mcp',
          'add',
          'browserless',
          '--url',
          'https://example.com/mcp?mode=test',
        ];
        expect(await runClient('codex', args, { inherit: true })).to.deep.equal(
          { code: 0, stderr: 'private' },
        );
        expect(spawn.secondCall.args[1]).to.deep.equal([
          '/d',
          '/v:off',
          '/s',
          '/c',
          `""%BROWSERLESS_AGENT_SETUP_SHIM%" ${args.join(' ')}"`,
        ]);
        expect(
          spawn.secondCall.args[2]?.env?.BROWSERLESS_AGENT_SETUP_SHIM,
        ).to.equal(shim);
        expect(spawn.secondCall.args[2]?.stdio).to.deep.equal([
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
          expect(spawn.callCount).to.equal(1);
        }
      } finally {
        if (oldPath === undefined) delete process.env.PATH;
        else process.env.PATH = oldPath;
        await home.cleanup();
      }
    });
  }
});
