import { expect } from 'chai';
import { Command } from 'commander';
import { PreconditionError } from '../../errors.js';
import { expectRejects } from '../../test-helpers/assertions.js';
import { captureAndClear } from '../../test-helpers/env.js';
import {
  installFakeKeychain,
  uninstallFakeKeychain,
} from '../../test-helpers/mock-keychain.js';
import { setupTempHome } from '../../test-helpers/temp-home.js';
import { registerAuthStatus } from './status.js';

describe('auth status', () => {
  it('reports conflicting legacy cloud credentials instead of saying no token exists', async () => {
    const home = await setupTempHome();
    const restoreEnv = captureAndClear(['BROWSERLESS_TOKEN']);
    const server = 'https://production-sfo.browserless.io';
    installFakeKeychain({
      [`${server}/`]: 'work',
      [`${server}:443`]: 'personal',
    });
    const program = new Command();
    registerAuthStatus(program);
    try {
      const error = await expectRejects(
        () =>
          program.parseAsync(['status', '--region', 'sfo'], { from: 'user' }),
        PreconditionError,
        /Multiple legacy credentials.*original --server URL/,
      );
      expect(error.code).to.equal('keychain-read-failed');
    } finally {
      uninstallFakeKeychain();
      restoreEnv();
      await home.cleanup();
    }
  });
});
