# Plan: configurable pet (6 improvements)

Status: **Proposed — awaiting user approval.
Not approval to implement.**

Base: `3221d6f`, clean `main`, v0.2.10.
Handoff: `77293ad1` coordinate_slice output.
No ADR, glossary, epic, or issues exist yet.
This plan names them as pending gates; it does
not create them. Nothing below is launched.

## Decisions already made (exact)

- Config: new `~/.pi/agent/neopokepetpi.json`.
  Precedence: argument > config > built-in
  default. `/pet feed <n>` also sets the
  persistent default.
- Bars: read live pi theme vars, convert
  OKHSL to truecolor/256; config overrides
  glyphs, colors, cells, thresholds.
  Custom bars are a config array.
- Messages: only `neopokepetpi.json`,
  per-pet, keyed by slug. Fallback:
  config pack → generic mood lines.
- Dialog: any position pi TUI allows.
- Zoom: numeric, recommended (below).

## Config shape (S1 defines, all reuse)

```json
{
  "feed": { "amount": 30 },
  "bars": {
    "glyphs": { "filled": "▓", "empty": "░" },
    "cells": { "energy": 4, "h5": 6, "week": 6 },
    "thresholds": [{ "pct": 70 }, { "pct": 90 }],
    "colors": { "energy": "accent", "h5": "accent" },
    "theme": "live"
  },
  "messages": {
    "pets": {
      "pikachu": {
        "mood": { "idle": ["…"], "happy": ["…"] },
        "workingVoices": ["…"],
        "time": { "morning": ["…"] },
        "intent": { "test": { "ok": ["…"] } }
      }
    }
  },
  "dialog": {
    "placement": "belowEditor",
    "position": "below"
  },
  "zoom": 1.0,
  "customBars": [
    { "id": "h5-daily", "label": "5h", "source": "h5",
      "cap": 10000000, "cells": 6 }
  ]
}
```

Unknown keys: ignore, do not crash.
Invalid values: fall back per-field to
the built-in default, never whole-file.
Reload: on next `render()` / command,
no watcher in v1. `state.ts` stays
runtime-only; config is separate.

## Evidence (verified at base)

- Feed: `pet-controller.ts:211` `feedPet()`
  hardcodes `addEnergy(30)`; `commands.ts:230`
  takes no arg; `electron-manager.ts:701`
  reuses `feedPet()`.
- Bars: `colors.ts:18` `bar()` hardcodes
  `▓`/`░`; `render.ts:59` `statusMeterLine()`
  hardcodes cells 4/6/6, thresholds 70/90,
  colors 84/214/203, one row.
- Messages: `content.ts` `MESSAGES`,
  `WORKING_VOICES` (7 keys, `pikachu`
  fallback), `TIME_LINES`, `INTENT_*`;
  `pet-controller.ts:29` `idlePool()`.
- Dialog: `render.ts:132,154,177,219`
  all `setWidget(..., belowEditor)`;
  `petdex-widget.ts:76` stacks `Image`,
  status `Text`, meter vertically.
- Zoom: `state.size: "small"|"large"` only
  (`state.ts:41`); budgets in
  `petdex-widget.ts:49`, `petdex-renderer.ts:141`,
  `render.ts:79`; cache keys in
  `terminal-sprite.ts:42`.
- Usage: `usage.ts` 5h/7d tokens+cost from
  `~/.pi/agent/sessions/*.jsonl`; caps
  `state.cap5h/capWeek` (10M/50M).
  Real provider limits are not exposed.
- Theme: `~/Repos/new-dotfiles/pi/agent/
  themes/pidotdev{,-light}.json` — OKHSL
  `vars`, `colors` alias var names.
  Extension API: `ctx.ui.theme`,
  `getTheme(name)`, `getAllThemes()`
  (`core/extensions/types.d.ts:176`).
- Placement: `WidgetPlacement` is only
  `"aboveEditor" | "belowEditor"`
  (`types.d.ts:42`, default `aboveEditor`).
  There is no `side`/`row` placement.
  Side-by-side must live inside the
  widget, not in `setWidget`.

## Slice list

| ID | Outcome | Covers | After |
|----|---------|---------|-------|
| S1 | Config loader + `/pet feed <n>` | 1 | — |
| S2 | Themed/configurable bars | 2 | S1 |
| S3 | Per-pet message packs | 3 | S1 |
| S4 | Dialog position, next to pet | 4 | S1 |
| S5 | Numeric zoom on small\|large | 5 | S4 |
| S6 | Declarative custom bars | 6 | S2 |
| S7 | Integration, docs, demo | all | S1–S6 |

Parallel: S2, S3, S4 after S1 (serialize
`render.ts` merges). S5 after S4
(both rewrite `render.ts` signatures).
S6 after S2, parallel with S3/S4/S5.

## Gates (all must pass before S1 starts)

1. Active ADR: `docs/adrs/` — config
   location/format/precedence, bar theme
   source, dialog axes, zoom model.
   No winner pre-filled except the
   decisions above; `review_adr_draft`
   only if a winner is bundled.
2. `docs/GLOSSARY.md` via `update_glossary`
   after the ADR is Active.
3. User approves this slice list, then
   gives an explicit start signal per
   slice. `implement_slice` is not
   launched by this plan.

## S1 — Config core + feed amount

Agent: `implement_slice`.
Deliverable: `extensions/config.ts`
(loader, validator, atomic writer,
defaults) + `feedPet(amount?)`:
bare `/pet feed` resolves config
(default 30); `/pet feed 100` feeds
100 **and** writes `feed.amount: 100`.
Clamp 0–100; non-numeric → error
notify, no write. Electron button
uses the resolved default.
Files: `extensions/config.ts`,
`pet-controller.ts`, `commands.ts`
(feed usage), `electron-manager.ts`,
`tests/config.test.ts`,
`tests/feed.test.ts`, `README.md`,
`CHANGELOG.md`, version bump.
Acceptance: precedence arg > config >
30 proven; persistence survives
restart; `npm test`, `typecheck`,
`lint` green. Demo: set 100, restart,
bare `/pet feed` feeds 100; `0`/`999`
clamp; `abc` errors.

## S2 — Themed, configurable bars

Agent: `implement_slice`.
Deliverable: `extensions/theme.ts`
(OKHSL→RGB→256/truecolor, `colors`
alias → `vars` resolution, live
`getTheme`/`theme` source, cache by
theme name+mtime) + `bar()`/`statusMeterLine()`
taking resolved `bars` config:
glyphs, cells, thresholds, per-bar
colors (theme-var name, hex, OKHSL,
or 256 number). Truecolor when the
terminal supports it, else 256.
Files: `extensions/theme.ts`,
`colors.ts`, `render.ts`, `config.ts`
schema, `tests/theme.test.ts`,
`tests/bars.test.ts`, README, bump.
Acceptance: both `pidotdev` themes
produce expected 256/truecolor
values; config override beats theme;
no-config output byte-identical to
v0.2.10. Demo: switch
`pidotdev` ↔ `pidotdev-light`, bars
recolor; override one bar's glyphs.

## S3 — Per-pet message packs

Agent: `implement_slice`.
Deliverable: `messages.pets[slug]`
in config only, slug = `asciiPetKey`
(ASCII) or `imagePetSlug` (Petdex).
Overrides mood lines, `workingVoices`,
`time` buckets, `intent` run/ok/fail.
Fallback per field: config pack →
`content.ts` generic (mood lines,
`WORKING_BASE` + generic voice).
Files: `extensions/config.ts` schema,
`content.ts` resolvers, `pet-controller.ts`
(`idlePool`, `setMood`, `setWorkingLine`),
`tests/messages.test.ts`, README, bump.
Acceptance: a pikachu-only pack changes
only pikachu; unknown slug uses
generic; empty arrays fall through.
Demo: add two lines for one pet,
restart, see them; remove pack, generic
returns. No new files in `~/.pi`.

## S4 — Dialog next to the pet

Agent: `implement_slice`.
Deliverable: `dialog.placement`
(`aboveEditor`|`belowEditor`, the
only `setWidget` values) ×
`dialog.position` relative to the pet
(`above`|`below`|`left`|`right`).
`above`/`below`: status line above/
below the pet art. `left`/`right`:
status beside the pet, inside one
widget — first verify pi-tui
`Container`/`Text` row support; if
vertical-only, join pre-rendered pet
lines + dialog lines into one `Text`
(ANSI/ASCII); native image: row if
possible, else documented `below`
fallback. All four `setWidget` sites
use the config. `/pet dialog <pos>`
sets both axes, persisted in config.
Files: `extensions/dialog.ts` (or in
`render.ts`/`petdex-widget.ts`),
`render.ts`, `petdex-widget.ts`,
`commands.ts`, `tests/dialog.test.ts`,
README, bump.
Acceptance: every placement×position
combo renders; default = today's
`belowEditor`+below; narrow terminals
wrap without losing the meter.
Demo: cycle `aboveEditor`, `left`,
`right`, `belowEditor` live.

## S5 — Zoom, numeric on presets

Agent: `implement_slice`.
Deliverable (recommendation, see
below): keep `small`|`large` as the
base preset and add `zoom: 0.5–2.0`
(step 0.1, config `zoom`, `/pet zoom
<n>`, clamp). Effective size =
preset dimensions × zoom, threaded
through `nativeImageBudget`,
`petdex-renderer` target/maxRows,
ASCII large-art gate, and every
cache key (`terminal-sprite.ts`
`petKey`, renderer hash, render
signatures). `zoom: 1.0` is exactly
v0.2.10. Files: `extensions/config.ts`,
`petdex-widget.ts`, `petdex-renderer.ts`,
`terminal-sprite.ts`, `render.ts`,
`state.ts` (migrate, keep `size`),
`commands.ts`, `tests/zoom.test.ts`,
README, bump.
Acceptance: `0.5` halves, `2.0`
doubles both paths; preset+zoom
combinations never stale-cache.
Demo: `zoom 0.5` → `1.5` → `2.0`.

**Zoom decision (recommendation):**
numeric on top of presets, not
replacing them. Rationale: presets
already encode tested art budgets
(26/40 cols, 3/6 rows); a bare
number has no anchor for native vs
ANSI. If the user wants presets only,
drop this slice's zoom and keep a
`small|medium|large` enum instead.

## S6 — Custom bars

Agent: `implement_slice`.
Deliverable: `customBars` array
rendered through S2's bar renderer.
Each: `id`, `label`, `source`
(`energy` | `h5` | `week` | `costH5`
| `costWeek`), optional `window`+
`cap` (per-bar override of the 5h/
weekly window, still local logs),
`cells`, `glyphs`, `thresholds`,
`visible`. A custom bar with `id`
`energy`/`h5`/`week` replaces that
built-in; others append in array
order. Single-row overflow: wrap
to a second meter row, never drop
silently. Files: `extensions/custom-bars.ts`
(or in `render.ts`), `usage.ts`
(window/cap params), `config.ts`,
`tests/custom-bars.test.ts`, README, bump.
Acceptance: redefining the 5h cap
per-bar differs from `/pet limit`;
cost bars show `$`; unknown `source`
skips with a warning. Demo: add a
cost bar and a short-window 5h bar.

## S7 — Integration, docs, demo

Agent: `implement_slice`.
Deliverable: one pass over all slices
together — full config reference in
`README.md` (every key, default,
precedence), `CHANGELOG.md` entry,
fresh `demo.png` showing a themed
bar + custom bar + side dialog, and
a final `npm test` / `typecheck` /
`lint` run. Files: `README.md`,
`CHANGELOG.md`, `demo.png`, version
bump. Acceptance: a fresh checkout
with only the README config example
reproduces every demo. Demo: the
captured `demo.png` itself.

## Remaining blockers / decisions

1. ADR + glossary + GitHub epic/child
   issues: pending, named above.
2. Zoom: numeric 0.5–2.0 (recommended)
   vs presets-only — user to confirm.
3. Dialog `left`/`right` on native
   images: depends on pi-tui row
   support found in S4's first task.
4. Bar truecolor vs 256-only: S2 picks
   per terminal capability; confirm
   if 256-only is acceptable.
5. Custom bar sources beyond
   energy/5h/week/cost: add a source
   in S6 only if a demo needs it.

## Acceptance report

```acceptance-report
{
  "criteriaSatisfied": [
    {
      "id": "criterion-1",
      "status": "satisfied",
      "evidence": "docs/plans/configurable-pet.md written; no code, issues, ADR, or glossary created"
    }
  ],
  "changedFiles": [
    "docs/plans/configurable-pet.md"
  ],
  "testsAddedOrUpdated": [],
  "commandsRun": [
    {
      "command": "git status --short; git log --oneline -3",
      "result": "passed",
      "summary": "clean tree at 3221d6f, v0.2.10"
    }
  ],
  "validationOutput": [
    "WidgetPlacement verified: only aboveEditor|belowEditor (pi-coding-agent types.d.ts:42)"
  ],
  "residualRisks": [
    "Zoom numeric vs presets-only unconfirmed",
    "Native-image left/right depends on pi-tui Container row support"
  ],
  "noStagedFiles": true,
  "diffSummary": "Plan only: one new docs/plans/configurable-pet.md",
  "reviewFindings": [
    "no blockers"
  ],
  "manualNotes": "Awaiting user approval of slice list, then per-slice start signals"
}
```
