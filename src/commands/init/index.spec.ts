import { expect } from 'chai';
import { Command } from 'commander';
import { registerInit } from './index.js';

describe('init usage', () => {
  for (const { args, code } of [
    { args: [], code: 'missing-agent' },
    { args: ['--agent', 'unsupported'], code: 'unknown-agent' },
  ]) {
    it(`reports the supported clients for ${code}`, async () => {
      const program = new Command().exitOverride();
      registerInit(program);
      const outcome = await program
        .parseAsync(['init', ...args], { from: 'user' })
        .catch((err: unknown) => err);
      expect(outcome).to.have.property('exitCode', 2);
      expect(outcome).to.have.property('code', code);
      expect(outcome)
        .to.have.property('message')
        .that.includes('claude-code|codex|cursor|opencode');
    });
  }
});
