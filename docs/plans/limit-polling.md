# Plan: poll provider limits for 5h/weekly bars

Status: **Proposed — plan only. No implementation.**
Base: `90575ab` on `main` (clean, v0.2.24).
Trunk-based: no branches; slices land
sequentially on `main` in order below.
Automated mode: no human interaction
after this plan. `Human acceptance` is
`Not required` for every slice.

## Decisions (exact)

- Scope: polling Anthropic + Codex usage
  APIs only. No pi-core change.
- Real polled data sets the `%` correctly.
  If a provider provides no data for a
  window, hide that bar.
- Config stays scalar
  `bars.enabled: auto|true|false`.
  No new config keys. Poll defaults are
  code constants: 5-minute interval,
  fallback last-good then heuristic,
  no notify on poll success/failure.
- `cap5h`/`capWeek` semantics unchanged;
  they are only the heuristic fallback.

## Evidence at base

- `docs/spikes/limit-bars-visibility.md`:
  pi exposes no limit; bars today are
  local session-log consumption vs
  `state.cap5h` (10M) / `state.capWeek`
  (50M).
- `extensions/usage.ts:getUsageWindows()`:
  local 5h/7d tokens+cost, 60s cache.
- `extensions/render.ts:hasLimits()`:
  OAuth + `anthropic`/`openai-codex`
  only; `statusMeterLines()` takes a
  single `showLimits?: boolean`; `render()`
  computes it once for both windows.
- `extensions/config.ts`: `bars.enabled`
  defaults `"auto"`, accepts `true`/
  `false`/`"auto"` only. Schema mirrors
  it in `neopokepetpi.schema.json`.
- `extensions/index.ts`: `session_start`/
  `session_shutdown` are the only
  lifecycle hooks; no poller exists.
- No `docs/GLOSSARY.md` or `docs/adrs/`
  at base. New terms below are
  **proposed**: *polled limit*, *last-good*,
  *heuristic* (local-log fallback).

## Slice list

| ID | Outcome | Agent | After |
|----|---------|-------|-------|
| L1 | Endpoint/auth verified | `evaluate_option` | — |
| L2 | Polling + cache core | `implement_slice` | L1 |
| L3 | Polled `%` wiring | `implement_slice` | L2 |
| L4 | Per-window hide | `implement_slice` | L3 |
| L5 | Last-good then heuristic | `implement_slice` | L4 |
| L6 | Schema + docs | `implement_slice` | L1, L5 |
| L7 | Integration + demo | `implement_slice` | L2–L6 |
| L8 | Reviews + gate | `implement_slice` | L7 |

Parallel: L6 with L3/L4 (serialize edits
to `config.ts`, schema, `README.md`).
All else sequential.

## L1 — Research spike: endpoints and auth

Agent: `evaluate_option`.
Deliverable: `docs/spikes/limit-polling-endpoints.md`
plus redacted fixture JSONs under
`tests/fixtures/limits/` (fixtures only,
no `extensions/` code).

Context: the old spike left polling
(option 4) as fragile and unverified.
Goal: for each provider, prove one
endpoint returns 5h **and** weekly `%`
(or state which window it lacks), with
the exact auth source pi can reuse.

Tasks: record URL, method, headers,
body, response fields (`%`, reset),
auth source (pi OAuth via
`modelRegistry` vs `~/.pi/agent/settings.json`
vs env var), expiry/401 behaviour,
rate limit, and a live `curl` proof
with secrets redacted. A provider with
no usable endpoint is a finding, not
a gap to paper over.

Files: `docs/spikes/limit-polling-endpoints.md`,
`tests/fixtures/limits/*.json`.

Acceptance: both providers verified or
explicitly found absent per window;
fixtures match the documented fields.
Demo: the `curl` proof and fixtures
reproduce the `%` values used in L2.

## L2 — Polling/cache core

Agent: `implement_slice`.
Deliverable: new `extensions/limits.ts`
with synchronous readers and an
async poller; `render()` never fetches.

Tasks: `POLL_INTERVAL_MS = 300_000`,
short fetch timeout, one in-flight
request per provider, poll on
`session_start` + every 5 minutes +
immediately on `model_select`, stop on
`session_shutdown`. Injectable `fetch`
for tests. Validate responses: finite
`%` clamped 0–100; missing/non-finite
field = absent window, not `0`.
Cache: per-window `{ pct, fetchedAt }`
plus a separate last-good copy.

Files: `extensions/limits.ts`,
`extensions/index.ts` (start/stop only),
`tests/limits.test.ts`.

Acceptance: no fetch in `render()`;
second poll within interval reuses
cache; concurrent polls dedupe; bad
payloads never overwrite good data.
Demo: fixture fetch returns 5h 42%,
weekly 7%; `getLimits()` reads them
without a render tick.

## L3 — Polled `%` wiring

Agent: `implement_slice`.
Deliverable: `statusMeterLines()` uses
a polled `%` when present, else the
existing local path, for both windows.

Tasks: built-in `h5`/`week` use polled
`%` (ignore `cap5h`/`capWeek` for that
window); custom `h5`/`week` sources
do the same; `energy`, `costH5`,
`costWeek` untouched. Render signature
includes polled values so a new poll
re-renders. `/pet limit` unchanged.

Files: `extensions/render.ts`,
`extensions/custom-bars.ts`,
`tests/bars.test.ts`, `tests/spike-limits.test.ts`.

Acceptance: polled 42% renders `42%`
even when local tokens imply another
`%`; absent poll keeps today's output.
Demo: swap a fixture from 42% to 88%,
next render shows 88%.

## L4 — Per-window hide

Agent: `implement_slice`.
Deliverable: replace the single
`showLimits` boolean with per-window
visibility; energy always shows.

Tasks: in `render()`, decide `h5` and
`week` independently from
`bars.enabled`, `hasLimits(provider,
oauth)`, and data presence (L2/L5).
`statusMeterLines()` takes per-window
flags and stays pure. `enabled: false`
hides both; `enabled: true` shows both
(heuristic `%` from L5); `auto` shows
a window only when data exists for
that window. Appended custom `h5`/
`week` bars follow the same rule;
`visible: false` and replace-by-id
keep precedence.

Files: `extensions/render.ts`,
`tests/spike-limits.test.ts`.

Acceptance: Anthropic fixture with
only 5h data shows `5h` but no `wk`;
Codex fixture with only weekly shows
`wk` but no `5h`; no-data `auto` shows
energy only. Demo: switch fixtures
between providers and watch one bar
disappear while the other stays.

## L5 — Fallback: last-good, then heuristic

Agent: `implement_slice`.
Deliverable: one resolver,
`resolveWindowPct(window)`, used by L3/L4.

Tasks: order is polled → last-good
(any age, in-memory only, reset on
`session_start`) → heuristic, where
heuristic is `getUsageWindows()` vs
`cap5h`/`capWeek` and applies **only**
when `enabled: true`. In `auto`, no
last-good means absent (hide, L4).
No `ctx.ui.notify`, no `warn()` for
poll failures anywhere.

Files: `extensions/limits.ts`,
`extensions/render.ts`,
`tests/limits.test.ts`.

Acceptance: success then failure keeps
the old `%`; failure before any success
hides in `auto` but shows heuristic in
`true`; zero notifications on failure.
Demo: kill the fixture endpoint after
a success — bars hold; restart with
it down — `auto` hides, `true` heals
with local `%`.

## L6 — Schema and docs

Agent: `implement_slice`.
Deliverable: documentation of L1–L5;
**no new config keys**.

Tasks: update only `bars.enabled`
descriptions in `neopokepetpi.schema.json`
(auto = per-window poll data; true =
force both via fallback; false = hide
both), the `README.md` `bars.enabled`
row, and a short *Polling* section
(endpoints, auth, 5-minute interval,
fallback, no notify). Reject as
non-goals: `bars.poll*`, per-window
`enabled`, notify flags. `CHANGELOG.md`
entry; no version bump (L7 bumps once).

Files: `neopokepetpi.schema.json`,
`README.md`, `CHANGELOG.md`,
`tests/schema.test.ts`.

Acceptance: schema still rejects
unknown keys; README example passes
`resolveConfig` unchanged; no key
added. Demo: copy the README example
into a fresh config, bars behave as
documented.

## L7 — Integration and demo

Agent: `implement_slice`.
Deliverable: L1–L6 wired end to end
on `main`, version bump to `0.2.25`.

Tasks: wire start/stop and
`model_select` re-poll; run `npm test`,
`npm run typecheck`, `npm run lint`,
schema check. Demo with injected
fixtures (no live keys in CI): local
model hides both bars in `auto`;
Anthropic fixture shows both; Codex
fixture shows both; one-window
fixture hides the other; endpoint
down falls back per L5; `enabled: true`
forces heuristic; `enabled: false`
hides all.

Files: `extensions/index.ts`,
`extensions/limits.ts`, `extensions/render.ts`,
`package.json` (version), `CHANGELOG.md`.

Acceptance: all checks green; demo
steps above pass in order. Demo: the
scripted fixture walk-through itself.

## L8 — Reviews and gate

Agent: `implement_slice`.
Deliverable: review pass over L1–L7
against this plan, fixes, re-run.

Tasks: fresh-context review of the
full diff (endpoint fields vs fixtures,
per-window hide, fallback order,
no-notify, no new keys, `render()`
stays synchronous); fix blockers only;
re-run `npm test`, `typecheck`, `lint`;
mark this plan `Done`.

Files: any file touched by L1–L7,
`docs/plans/limit-polling.md` (status only).

Acceptance: no blockers; every slice's
acceptance is met by a named test or
demo step. Demo: review report with
zero blockers.

## Non-goals

- pi-core `Model.limits` / `getRateLimits()`.
- New config keys, persistence of
  last-good, cost-bar changes,
  Electron changes, `/pet limit`
  changes, notify on poll failure.
