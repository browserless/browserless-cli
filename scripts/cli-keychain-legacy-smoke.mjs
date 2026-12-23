import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Entry, findCredentials } from '@napi-rs/keyring';
import { clearToken, resolveToken } from '../build/auth/store.js';
import { setupSmokeEnv } from './lib/setup.mjs';

process.env.BROWSERLESS_TELEMETRY_DISABLED = '1';

assert.ok(['linux', 'win32'].includes(process.platform));
if (process.platform === 'linux') {
  assert.throws(
    () => findCredentials('@browserless.io/cli'),
    /zbus error: failed to connect to/,
    'This smoke must run without Secret Service',
  );
}

const server = 'https://production-sfo.browserless.io';
const slots = ['', '/', ':443', ':443/'].map(
  (suffix) => new Entry('@browserless.io/cli', `${server}${suffix}`),
);
const alias = slots[1];
const token = randomUUID();
const { cleanup } = setupSmokeEnv({ disableKeychain: false });
const warnings = [];
const warn = console.warn;

try {
  for (const slot of slots) {
    assert.ok(
      slot.getPassword() === null,
      'Refusing to touch an occupied slot',
    );
  }
  alias.setPassword(token);
  console.warn = (message) => warnings.push(message);
  const resolved = await resolveToken({ server });
  assert.ok(resolved.token === token && resolved.source === 'keychain');
  assert.equal(warnings.length, 0);
  console.log('Legacy alias read through native keychain');

  await clearToken(server);
  assert.ok(
    alias.getPassword() === null,
    'Logout left the legacy alias behind',
  );
  console.log('Logout deleted the native legacy alias');

  await assert.rejects(() => resolveToken({ server }), { code: 'no-token' });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /--server <exact URL>.*sign in again/i);
  console.log('Missing token emitted one recovery warning');
} finally {
  console.warn = warn;
  try {
    if (alias.getPassword() === token) alias.deletePassword();
  } finally {
    cleanup();
  }
}
