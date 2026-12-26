# Plan: GitHub review issues #1–34

Status: **Proposed — awaiting user approval. Not approval to
implement.**

Parent: the 34-issue set itself. There is no epic or milestone;
each issue is linked by number below. Base: `9cfb9b5`, clean
`main`, v0.2.3. All 34 issues were re-fetched with
`gh issue view -R ElderMael/neo-pokepet-pi` (all `OPEN`).

No `docs/GLOSSARY.md` or `docs/adrs/` exists at the base
revision, so no glossary term or Active ADR constrains this
plan. Opus was unavailable (OpenRouter key limit $0); Qwen4-35B
is the highest-capability usable model for review of this plan.

## Issue mapping (every issue exactly once)

| Slice | Issues | Observable outcome |
|---|---|---|
| S1 | #1, #4, #5 | Traversal, shell and PID inputs are validated before use. |
| S2 | #2, #3 | Electron trust boundary hardened; `electron`/`sharp` CVEs fixed. |
| S3 | #6 | `running` mood has messages; `tsc --noEmit` gate exists. |
| S4 | #11, #13, #21 | `visible` persists; one energy rate; atomic, validated state. |
| S5 | #9, #10, #12, #23 | Bubble expires; prepare failure is cached; `working` rows agree; hidden pet is idle. |
| S6 | #8, #14 | `awake.ts` is the keep-awake source; `size: large` is reachable. |
| S7 | #7 | `index.ts` is wiring only; behaviour is unchanged. |
| S8 | #16, #17, #26 | One atlas pipeline, one animation helper set, bounded caches/log. |
| S9 | #19, #25 | Install keeps validated path; every fetch has a timeout. |
| S10 | #18, #20, #24, #34 | Hot path caches; `feedPet()` is shared; usage scan is incremental; `ps` caps early. |
| S11 | #15 | Handler-level tests cover the behaviours above. |
| S12 | #27, #32 | CLI has help/version/list/remove; `/pet help` matches aliases. |
| S13 | #28, #29, #30 | Window, renderer redraw and reduced-motion are configurable/paused. |
| S14 | #22, #31, #33 | CI runs tests; README and contributor scaffolding are current. |

Counts: 3+2+1+3+4+2+1+3+2+4+1+2+3+3 = 34. Slices are vertical:
each spans the code, tests and (where shipped) version bump
needed for its outcome, not one layer of the stack.

## Ordering decision: severity first, then #7

**Do not extract the god-file first.** Fix the blocker/major
bugs in place in S1–S6, extract in S7, then do the refactors
that extraction makes cheap (S8–S10). Rationale:

- S1–S6 touch disjoint-ish regions of `index.ts` (uninstall,
  kill, tick, render, keep-awake). Extracting first would make
  every one of those fixes land in four new files, inflating
  each diff and burying the bug fix under moves.
- Extraction (S7) is the only slice with no user-visible
  change; it is provable only once a typecheck gate (S3) and
  frozen behaviour (S1, S4–S6) exist.
- Refactors that *depend* on the new module boundaries —
  `feedPet()` (S10/#20), `ps` (S10/#34), help-from-switch
  (S12/#32), tick pause (S13/#30) — are therefore after S7.
- Severity still leads: #1/#2/#3 (blocker/major security) are
  S1–S2, before any pure refactor.

## Dependencies (acyclic; `A → B` means A before B)

- S1 → S2 (shared `electron-manager.ts`); S1 → S9, S12
  (`cli.js`, `petdex.ts`); S1 → S7.
- S2 → S10 (#20 feed endpoint shape; #18 broadcast);
  S2 → S13 (`main.cjs`/`renderer.js`).
- S3 → S7 (typecheck proves extraction); S3 → S14 (CI gate).
- S4 → S7, S8 (event-log format), S10 (#18/#23 build on
  `visible` and the single energy rate).
- S5 → S7, S10 (broadcast dedup, hidden-tick pause).
- S6 → S7, S8 (deduplicate `sprites.ts` only after
  `buildLargeFrame` is wired).
- S7 → S8, S10, S11, S12, S13.
- S8 → S10 (atlas cache keys); S9 → S12 (CLI fetch helper).
- S10 → S11 (tests pin final shapes); S11, S2, S3 → S14.
- S12, S13 → S14 (README documents final CLI/help/config).

No slice depends on a later one. Parallelism: S1 and S3 can
run concurrently (disjoint files except `index.ts` vs
`content.ts`/`package.json` — land S1 first if one writer).
All other slices are sequential in the main checkout, one
writer, as authorised.

## Per-slice detail

### S1 — Security inputs: #1, #4, #5

Context: the three exploitable inputs are the same class —
untrusted strings reaching `rmSync`/`execSync`/`process.kill`.
Fixing them together shares one slug/containment helper.

- Goal: slugs match `^[a-z0-9-]+$` and resolve inside their
  root; `spritesheetPath` is relative, `..`-free, `.webp` or
  `.png`; `npx` is invoked via `execFileSync` with an argv
  array; `/pet kill` requires `^\d+$`, `>= 2`, not `process`
  pid/ppid; `path.txt` `rel` is containment-resolved; PID file
  uses `O_EXCL`/0600 and the pid is re-verified with
  `isPokepetCompanion()`; native-cache `filename` is
  `basename()`-checked.
- Files: `extensions/petdex.ts`, `extensions/index.ts`
  (uninstall, kill), `scripts/cli.js`,
  `extensions/electron-installer.ts`,
  `extensions/electron-manager.ts`,
  `extensions/petdex-native-renderer.ts`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run check-version`
  (bump + `CHANGELOG.md` entry; create its `Unreleased`
  heading here).

### S2 — Electron trust boundary + deps: #2, #3

- Goal: `sandbox: true` (fix setuid helper), per-launch token,
  `POST`-only `/action/feed`, strict origin, `default-src
  'self'` CSP, `setWindowOpenHandler`/`will-navigate`, schema-
  validated SSE `JSON.parse`, `parseInt` radix-checked; dead
  `/state`, `/action/feed`, `closeWindow` wired or deleted.
  `electron >= 42.11.16`, `sharp >= 0.35.5`, regenerated
  lockfile; re-check the advisory DB at fix time.
- Files: `extensions/electron/{main.cjs,preload.cjs,index.html,
  renderer.js}`, `extensions/electron-manager.ts`,
  `package.json`, `package-lock.json`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run check-version`,
  `npm audit` (CI audit gate itself is S14/#22).

### S3 — `running` + typecheck: #6

- Goal: add the `running` array to `MESSAGES`; add
  `typescript`, `tsconfig.json`, and a `typecheck` script
  (`tsc --noEmit`). CI gating is S14.
- Files: `extensions/content.ts`, `package.json`,
  `package-lock.json`, `tsconfig.json`.
- Checks: `npm run typecheck`, `npm test`, `npm run lint`,
  `npm run check-version`.

### S4 — Persistence and energy: #11, #13, #21

- Goal: `visible` in `SavedState`, restored, and `saveState()`
  in `hide`/`show`; one energy rate shared by live decay and
  saved-state decay; `saveState()` via tmp-file + `renameSync`;
  corrupt JSON, invalid `lastSeen` and out-of-range `energy`
  rejected; event lines parsed per-line.
- Files: `extensions/state.ts`, `extensions/index.ts`,
  `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S5 — Tick/render bugs in place: #9, #10, #12, #23

- Goal: `broadcastState()` after dedup (or dedup `showBubble`
  by text); terminal-sprite failure sets a marker so `tick()`
  does not retry/notify every 180 ms; `working` maps to one
  row set in terminal and Electron (direction-aware or
  aligned); hidden pet pauses `tick()` and skips
  `stopElectron()`.
- Files: `extensions/index.ts`, `extensions/petdex-renderer.ts`,
  `extensions/electron/renderer.js`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S6 — Revive dead modules: #8, #14

- Goal: import `awake.ts` from `index.ts` and delete the
  duplicate keep-awake code; add `/pet size small|large`
  routing ASCII through `buildLargeFrame` (or delete
  `sprites.ts` if the decision is to drop large art — decide
  in this slice, not later); `startAwake` returns a promise
  that surfaces async spawn errors before reporting success.
- Files: `extensions/index.ts`, `extensions/awake.ts`,
  `extensions/sprites.ts`, `extensions/state.ts`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S7 — Split the god-file: #7

- Goal: extract `terminal-sprite.ts`, `pet-controller.ts`,
  `commands.ts`, `render.ts` from `index.ts`; `index.ts`
  keeps only wiring (`pi.on`/`registerCommand` dispatch);
  rename inverted `shouldRenderAsciiFallback()`. No behaviour
  change — existing tests must pass untouched.
- Files: `extensions/index.ts`, new
  `extensions/{terminal-sprite,pet-controller,commands,render}.ts`,
  `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S8 — Deduplicate renderers: #16, #17, #26

- Goal: extract `petdex-atlas.ts` (constants, validation,
  row/frame iteration, hashing, one `CACHE_VERSION`);
  explicit row→state data; share `lift`, the opts type and
  `swayFor(mood, idx, lively)` between `mons.ts`/`sprites.ts`
  and make eye shape a typed contract; prune both caches by
  age/size and rotate/truncate the event log on write.
- Files: `extensions/petdex-atlas.ts` (new),
  `extensions/petdex-renderer.ts`,
  `extensions/petdex-native-renderer.ts`,
  `extensions/mons.ts`, `extensions/sprites.ts`,
  `extensions/state.ts`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S9 — Install and fetch timeouts: #19, #25

- Goal: `installPetdexPet` keeps the validated
  `spritesheetPath` (fallback only on `validatePetJson`
  failure) and validates before downloading both assets;
  every `fetch()` in `petdex.ts` and `cli.js` uses
  `AbortSignal.timeout(...)`.
- Files: `extensions/petdex.ts`, `scripts/cli.js`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S10 — Hot path and shared controllers: #18, #20, #24, #34

- Goal: cache the loaded pet by slug/mtime; broadcast only on
  change; gate `findCompanionPids()` behind a TTL/`companionPid`
  check; export `feedPet()` from the controller and call it
  from `electron-manager.ts` and `commands.ts`; incremental,
  size-capped, mtime-keyed usage scan; cap `ps` collection at
  the display limit instead of parsing all of `ps -ax`.
- Files: `extensions/electron-manager.ts`,
  `extensions/pet-controller.ts`, `extensions/commands.ts`,
  `extensions/render.ts`, `extensions/usage.ts`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S11 — Test coverage: #15

- Goal: export pure functions and inject `now`/`random`/`ctx`;
  add handler tests for uninstall traversal, hide persistence
  and prepare failure plus a `cli.js` smoke test, so the
  uninstall test exercises `/pet uninstall` itself.
- Files: `tests/*.test.ts`, the modules they pin (exports
  only — no behaviour change).
- Checks: `npm test` (coverage of new files), `npm run lint`,
  `npm run typecheck`, `npm run check-version`.

### S12 — CLI and help: #27, #32

- Goal: CLI `--help`, `--version`, `list`, `remove`; derive
  `/pet help` from the command switch (or sync it) and sync
  the README alias list, including `caffeinate`,
  `remove`/`delete`, `limits`/`usage`.
- Files: `scripts/cli.js`, `extensions/commands.ts`,
  `README.md`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S13 — Electron window, redraw, motion: #28, #29, #30

- Goal: window size, display and position configurable via
  state file/env; skip `drawImage` when the frame is
  unchanged; reduced-motion/animation-pause setting honouring
  `prefers-reduced-motion` and env, in both the 180 ms tick
  and Electron durations.
- Files: `extensions/electron/{main.cjs,index.html,renderer.js}`,
  `extensions/pet-controller.ts`, `extensions/render.ts`,
  `extensions/colors.ts`, `tests/`.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`.

### S14 — CI, docs and scaffolding: #22, #31, #33

- Goal: run `npm test` (and the S3 typecheck) in both
  workflows, pin one Node version, include `scripts/` and
  `tests/` in the version-bump check; refresh README
  structure and env vars; add `CONTRIBUTING.md`, issue/PR
  templates, `CODEOWNERS`, `.editorconfig`, `.nvmrc` and
  `engines` in `package.json`.
- Files: `.github/workflows/{lint,publish}.yml`,
  `scripts/check-version-bump.js`, `README.md`,
  `CHANGELOG.md`, `package.json`, new scaffolding files.
- Checks: `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run check-version`, `npm audit` (in CI).

## Version-bump rule

Slices land sequentially on `main`, one writer. Every slice
bumps the patch version and adds a `CHANGELOG.md` entry, so
`npm run check-version` passes against the previous slice's
`main`. If the slices are instead stacked as one PR, bump
once at the end and re-run the check against `origin/main`.
`docs/plans/`-only changes never bump (they are outside
`shouldRunReleaseChecks`).

## Open decisions for approval

1. S6: revive `sprites.ts` large art or delete it?
2. S5/#12: make `working` direction-aware or align both
   tables to rows 1–2 (per README)?
3. S13/#28: which state-file/env keys configure the window?
4. Human acceptance: `Undecided` for every slice until the
   user records a decision; this plan does not set it.
