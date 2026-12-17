# profile

## Sub-features

- Cloud profiles: list (with `--limit` and `--offset` validation), show, rename, delete.
- Local discovery: `profile sources`, `profile exclude`.

## How to get to it (user POV)

`browserless profile list`, `browserless profile show <name>`, and so on.

## Driving it with the CLI smoke

The smoke seeds `demo-profile` on its stub server, then renames it to
`demo-renamed` and deletes it. Afterwards, `show` must exit 5.

## Gotchas

- `--limit abc` and `--offset -1` must exit 2, with no request sent.
- Capture and launch spawn a real Chrome, so they're CI-only (`npm run test:capture`, `test:launch`).
