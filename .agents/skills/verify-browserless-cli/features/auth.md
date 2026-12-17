# auth

## Sub-features

- Token login, status, logout. Browser sign-in goes through the hosted MCP OAuth endpoints.

## How to get to it (user POV)

`browserless auth login`, then `browserless auth status`, then `browserless auth logout`.

## Driving it with the CLI smoke

`node scripts/cli-smoke.mjs` covers login with a stub token, status, and
"auth logout clears credentials".

## Gotchas

- Browser OAuth needs a real browser and the hosted server, so it isn't covered locally.
- With the keychain disabled, credentials land in the temp HOME config. Check that file to prove logout really cleared them.
