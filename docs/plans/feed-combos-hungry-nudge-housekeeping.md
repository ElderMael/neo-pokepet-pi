# Plan: Feed combos, hungry nudge, housekeeping

Status: **Proposed — awaiting approval. Not approval to
implement.**

Parent: none (three approved improvements, one epic). Base:
`382cd14`, clean `main`, v0.2.32. No `docs/GLOSSARY.md` or
`docs/adrs/` exists at the base revision, so no glossary term
or Active ADR constrains this plan.

## Goal

Land three independently valuable improvements as small,
vertically complete slices — each with an observable outcome,
tests, a demo, a `feat`/`fix` commit and a `chore(release)`
version bump (next patch, in merge order, starting 0.2.33) —
then one integration pass.

## Slices

| ID | Slice | Observable outcome | Depends on |
|---|---|---|---|
| S1 | Feed combos (core) | Two feeds within the window stack into one combo line. | — |
| S2 | Maximum Tomato combo | Two Maximum Tomatoes say `MAXIMUM TOMATO MAXIMUM`. | S1 |
| S3 | Hungry nudge: notify once | At low energy, one notify, after idle hints. | — |
| S4 | Hungry nudge: nap until fed | Pet naps at very low energy, wakes on feed. | S3 |
| S5 | Test isolation (`HOME` race) | `npm test` reports the same count, repeatedly. | — |
| S6 | CI actions Node 24 | Workflows use Node-24 action majors. | — |
| S7 | CHANGELOG order | Sections sorted newest-first by semver. | — |
| S8 | Integration | Full suite green; all slices on `main`. | S1–S7 |

S1–S4 are one sequential lane (each slice's tests guard the
next). S5–S7 are independent and may run in parallel with
S1–S4, but their version bumps are assigned in merge order
on `main`, not in parallel. S8 is not a feature slice.

## S1 — Feed combos (core)

### Context

Feeding twice quickly currently just re-rolls a single
`feedPetLine`/`feedNotify` (extensions/content.ts,
extensions/pet-controller.ts `feedPetResult`,
extensions/commands.ts `/pet feed`). A combo should make
the second feed feel like a stack, not a repeat.

### Goal

A second `/pet feed` within the combo window (default
proposed: 3 s, measured from the first feed) renders one
combo line listing both foods, e.g. `🍇🍓 double snack!`,
and the energy from both feeds still applies. A feed
outside the window, or after a combo, starts a fresh
window. Single feeds are unchanged.

### Tasks

- Track last feed (`at`, `food`) in `PokeState`
  (extensions/state.ts) or `runtime` (extensions/runtime.ts);
  persist only if needed for reload — decide in slice.
- In `feedPetResult` (extensions/pet-controller.ts):
  detect a combo, build a combo bubble line via a new
  `feedComboLine` in extensions/content.ts, and return a
  `combo` flag/foods on `FeedResult`.
- In extensions/commands.ts, render a combo notify
  (new `feedComboNotify` or extend `feedNotify`) showing
  both emojis/names and the combined energy.
- Tests: extend tests/feed.test.ts and tests/content.test.ts
  — in-window combo, out-of-window single, mixed foods,
  energy summed and clamped at 100.
- Demo: `/pet feed berry` then `/pet feed Oran Berry`
  within 3 s; screenshot/terminal capture of the combo
  line. Bump version; update CHANGELOG.md.

## S2 — Maximum Tomato combo

### Context

Maximum Tomato (extensions/content.ts `FEED_FOODS`, last
entry, amount 100, Kirby's legendary snack) already has
special lines. Two in quick succession deserve a shout.

### Goal

When the S1 combo is exactly two Maximum Tomatoes, the
bubble and notify read `MAXIMUM TOMATO MAXIMUM` (Kirby),
regardless of the generic combo template. Other combos
are unaffected.

### Tasks

- Special-case in `feedComboLine`/`feedComboNotify`
  (extensions/content.ts) keyed on both foods being the
  Maximum Tomato entry (match by name/emoji, not index).
- Tests: tests/feed.test.ts / tests/content.test.ts —
  double Maximum Tomato line; Maximum Tomato + other food
  uses the generic S1 combo.
- Demo: feed Maximum Tomato twice within the window.
  Bump version; update CHANGELOG.md.

## S3 — Hungry nudge: notify once

### Context

At energy < 20, `idlePool` (extensions/pet-controller.ts)
already adds hint lines. The escalation is a single,
non-spammy notify before the pet naps.

### Goal

When energy falls below the notify threshold (proposed:
< 10, inside the existing < 20 hint band — see Open
decisions), `tick` fires exactly one
`runtime.ctxRef?.ui.notify(...)` via extensions/index.ts,
latched until energy recovers to ≥ 20 (or a feed occurs).
Idle hints below 20 are unchanged.

### Tasks

- Add a `hungryNotified` latch to `PokeState`
  (extensions/state.ts); reset on feed and on energy ≥ 20.
- In `tick` (extensions/pet-controller.ts), after decay,
  fire the notify only when crossing the threshold and
  unlatched; guard for `runtime.ctxRef` being unset.
- Tests: tests/state.test.ts / tests/feed.test.ts — notify
  once across many ticks, re-arm after recovery, no notify
  when fed first. Bump version; update CHANGELOG.md.

## S4 — Hungry nudge: nap until fed

### Context

S3 warns once; the final escalation is the pet giving up
and napping until fed.

### Goal

At the nap threshold (proposed: energy < 5, see Open
decisions), `tick` forces mood `sleep` (and stays there,
ignoring the normal 30 s/90 s sleep timers) until
`feedPetResult` raises energy above the threshold, which
wakes the pet to `happy`.

### Tasks

- In `tick`, force/set `sleep` at the nap threshold and
  suppress idle/guard transitions while napping.
- Wake path in `feedPetResult` (extensions/pet-controller.ts).
- Tests: tests/state.test.ts — nap at threshold, stay
  asleep across ticks, wake on feed, no nap above it.
- Demo: drain energy to < 5, observe nap, feed, observe
  wake. Bump version; update CHANGELOG.md.

## S5 — Test isolation: `HOME` race

### Context

`npm test` intermittently reports 300 vs 301 tests and
whole-file failures. Twelve tests/*.test.ts files set
`process.env.HOME` at module load; 22 do not, and
extensions/state.ts computes its dir from `homedir()`
at import time.

### Goal

A diagnosed root cause and a fix such that repeated
`npm test` runs (proposed: 5 consecutive) report the
identical test count with no whole-file failures.

### Tasks

- Reproduce first (run `npm test` 5×; check
  `--test-concurrency` default and child-process `HOME`
  inheritance). Record the cause in the slice commit.
- Fix, preferring a shared helper (`tests/helpers/home.ts`
  or per-file `mkdtemp` + dynamic `import` after setting
  `HOME`, as tests/feed.test.ts already does) over
  serialising the whole suite; serialise only if the
  diagnosis demands it.
- Verify: 5 consecutive `npm test` runs, identical count;
  `npm run lint`, `npm run typecheck`. Bump version;
  update CHANGELOG.md.

## S6 — CI actions on Node 24

### Context

`.github/workflows/lint.yml` and `publish.yml` use
`actions/checkout@v4` and `actions/setup-node@v4`
(Node 20 runtime, deprecated); both already pin
`node-version: 24`.

### Goal

Both workflows use the current Node-24 action majors
(proposed: `@v5` for both actions), with no other
workflow change.

### Tasks

- Bump both `uses:` lines in both workflows; verify each
  action's `action.yml` `runs.using` is `node24` before
  merging (do not assume the major).
- Verify: `npm run lint`, `npm run typecheck`, `npm test`;
  a green `Lint` and `Publish` run on `main`. Bump
  version; update CHANGELOG.md.

## S7 — CHANGELOG order

### Context

CHANGELOG.md sections are out of order (e.g. `## 0.2.11`
above `## 0.2.25`–`0.2.32`).

### Goal

Every `## X.Y.Z` section sorted descending by semver,
entry text unchanged.

### Tasks

- Re-sort sections descending by semver; preserve each
  entry's body verbatim. Add a test or script guard only
  if cheap (e.g. a one-off check in tests/schema.test.ts
  style) — otherwise note the manual check.
- Verify: `npm run lint`, `npm run typecheck`, `npm test`.
  Bump version; update CHANGELOG.md (new entry on top).

## S8 — Integration

### Context

Each slice was verified alone; the epic is done only
when they compose on `main`.

### Goal

Full suite, lint and typecheck green on `main` with all
slices merged and pushed.

### Tasks

- Run `npm test`, `npm run lint`, `npm run typecheck` on
  the merged `main`; fix any cross-slice collision
  (e.g. duplicate version bumps) in a `fix` commit.
- Commit and push to `main` (publish fires on push).

## Open decisions (defaults proposed, need approval)

1. Combo window: 3 s? Any two foods, or same-food only?
   Does a third quick feed extend the combo?
2. Nudge thresholds: notify at < 10 and nap at < 5, with
   re-arm at ≥ 20? Should napping pause energy decay?
3. S5 fix shape: per-file `HOME` helper vs suite
   serialisation — decided by the S5 diagnosis.
4. S6 action majors: `@v5` — confirm `node24` in each
   `action.yml` during implementation.
5. Human acceptance for every slice: **Undecided**
   (no recorded decision yet).

## Verification (every slice)

`npm test`, `npm run lint`, `npm run typecheck`, plus
the slice's demo and a version bump in a separate
`chore(release)` commit after the `feat`/`fix` commit.
