import { expect } from 'chai';
import { Command } from 'commander';
import sinon from 'sinon';
import { registerInit } from './index.js';
import { startStubServer } from '../../test-helpers/stub-server.js';

describe('init usage', () => {
  it('stops on a rejected override instead of starting browser sign-in', async () => {
    const server = await startStubServer();
    server.setResponse(401, '{}');
    const env = sinon.stub(process, 'env').value({
      ...process.env,
      BROWSERLESS_TOKEN: 'rejected-test-token',
      BROWSERLESS_MCP_URL: server.url,
    });
    try {
      const program = new Command().exitOverride();
      registerInit(program);
      const result = await program
        .parseAsync(
          ['init', '--agent', 'cursor', '--server', server.url, '--no-browser'],
          { from: 'user' },
        )
        .catch((err: unknown) => err);
      expect(result).to.have.property('code', 'invalid-token');
      expect(result)
        .to.have.property('message')
        .that.includes('Unset it or replace it');
      expect(server.recorded).to.have.lengthOf(1);
    } finally {
      env.restore();
      await server.close();
    }
  });

  for (const { args, code } of [
    { args: [], code: 'missing-agent' },
    { args: ['--agent', 'unsupported'], code: 'unknown-agent' },
  ]) {
    it(`reports the supported clients for ${code}`, async () => {
      const program = new Command().exitOverride();
      registerInit(program);
      const isTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
      Object.defineProperty(process.stdin, 'isTTY', {
        value: false,
        configurable: true,
      });
      let outcome: unknown;
      try {
        outcome = await program
          .parseAsync(['init', ...args], { from: 'user' })
          .catch((err: unknown) => err);
      } finally {
        if (isTTY) Object.defineProperty(process.stdin, 'isTTY', isTTY);
        else Reflect.deleteProperty(process.stdin, 'isTTY');
      }
      expect(outcome).to.have.property('exitCode', 2);
      expect(outcome).to.have.property('code', code);
      expect(outcome)
        .to.have.property('message')
        .that.includes('claude-code|codex|cursor|opencode');
    });
  }
});
