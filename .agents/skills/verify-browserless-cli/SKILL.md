---
name: verify-browserless-cli
description: Drive the browserless CLI (the `browserless` terminal command) end to end the way a user does, against a local stub server with a throwaway HOME, and capture a transcript as proof. Use after changing any command, flag, config, auth or profile code, before calling the work done.
---

# Verify browserless-cli

The surface is a short-lived CLI. There's no server to keep alive: build once,
then run each command in a hermetic temp HOME. Real-browser capture, launch,
keychain and discovery smokes need a display and OS keychain. They run in CI
(`.github/workflows/ci.yml`) and are out of scope here unless the host has them.

## Launch

```bash
npm ci
npm run build                      # writes build/cli.js
mkdir -p /tmp/verify-cli/bin /tmp/verify-cli/evidence
ln -sf "$PWD/build/cli.js" /tmp/verify-cli/bin/browserless
export PATH=/tmp/verify-cli/bin:$PATH BROWSERLESS_TELEMETRY_DISABLED=1
```

This puts the fresh build on `PATH` without `npm link`, so the global install
stays untouched. Always set `BROWSERLESS_TELEMETRY_DISABLED=1` so runs never
count as real usage.

## Doctor

```bash
command -v browserless && browserless --version   # must print package.json "version"
```

A different version or path means you're driving a stale or global install.
Rebuild and re-check `PATH`.

## Drive

The core check runs every command against an in-process stub server, with a
temp HOME, a seeded fake Chrome profile and the keychain disabled:

```bash
node scripts/cli-smoke.mjs 2>&1 | tee /tmp/verify-cli/evidence/cli-smoke.log
```

Ready means it ends with `N passed, 0 failed` and exits 0. To drive one command
by hand, copy the env block from the top of `scripts/cli-smoke.mjs` (HOME,
`BROWSERLESS_ACCEPT_TERMS=1`, `BROWSERLESS_DISABLE_KEYCHAIN=1`, stub URL) so you
never touch the real `~/.config` or keychain. Per-feature recipes are in
[`features/`](features/README.md).

## Evidence

Save transcripts under `/tmp/verify-cli/evidence/` (create it first). A proof
shows the command you ran, its exit code, and the resulting state: config file
contents, profile list output, or the stub request it made. Check exit codes
against `src/errors.ts` (2 = usage, 5 = not found). Exit 0 alone isn't proof.

## Cleanup

```bash
rm -rf /tmp/verify-cli/bin           # keep /tmp/verify-cli/evidence
```

The smoke removes its own temp HOME and stub server.
