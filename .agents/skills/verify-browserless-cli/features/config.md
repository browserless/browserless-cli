# config

## Sub-features

- `config get / set / unset› for CLI settings.

## How to get to it (user POV)

`browserless config set <key> <value>›, then `browserless config get <key>›.

## Driving it with the CLI smoke

The smoke runs set, get and unset round trips in the temp HOME.

## Gotchas

- Proof is the value read back by `get›, plus the config file on disk. A zero exit code isn't enough.
