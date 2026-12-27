# AGENTS

Project guidance for `neo-pokepet-pi`. Global rules
(`~/.AGENTS.md`) still apply.

## Commit Messages

Follow https://cbea.ms/git-commit/ and conventional
commits: https://www.conventionalcommits.org/en/v1.0.0/
Use atomic commits; split a feature from its release
bump (`feat(...)` then `chore(release): bump X.Y.Z`).

## Markdown Rules

Keep lines within 80 characters, except tables and
links.

## CI

Two workflows, both Node 24, both run `npm ci`:

- `.github/workflows/lint.yml` — on every push and PR
  to `main`: `npm run lint` (Biome), `npm test`,
  `npm run typecheck`. On PRs only it also runs
  `npm run check-version`, which requires a
  `package.json` version bump and a `CHANGELOG.md`
  change versus `origin/main`.
- `.github/workflows/publish.yml` — on push to `main`
  only, and only when a tarball file changes
  (`package.json`, `package-lock.json`, `extensions/**`,
  `scripts/cli.js`, `README.md`, `LICENSE`,
  `CHANGELOG.md`): lint, test, typecheck, then
  `npm publish --provenance` via OIDC trusted
  publishing (`id-token: write`). No local npm token
  is needed; a local `npm publish` needs `npm login`.

## Release

1. Implement with tests; `npm test`, `npm run
   typecheck`, `npm run lint` must pass locally.
2. Commit the feature, then a `chore(release)` commit
   bumping `package.json` (patch by default) and
   promoting the `Unreleased` CHANGELOG entry to the
   new `## X.Y.Z` section. `Unreleased` sections must
   sit between the top two released sections
   (`tests/changelog.test.ts` enforces this).
3. Push to `main`; the publish workflow publishes
   automatically. Verify with:

   ```bash
   gh run list --limit 5
   gh run watch <id> --exit-status
   npm view @eldermael/neo-pokepet-pi version
   ```

## Install (local dev)

Only the npm extension: `pi install npm:@eldermael/
neo-pokepet-pi`. Do not add a project-local
`.pi/settings.json` entry — two installs both render
the widget and the golden surge bar flickers.
