# SPIKE: disable 5h/weekly bars when the model has no limits

Status: implemented (L1–L7, 0.2.25).
Date: 2026-12-26. Base: `653efb4` (0.2.23).

## Question

Can the 5h/weekly bars be disabled when the
active model/subscription has no limits?

## Finding: today, "limits" are local caps, not provider limits

- `extensions/usage.ts:4-6`: real Anthropic/OpenAI
  5h/weekly subscription limits are *not*
  exposed to extensions and are not stored
  locally. The bars measure consumption from
  `~/.pi/agent/sessions/*.jsonl` against
  user caps (`state.cap5h` 10M, `state.capWeek`
  50M, `/pet limit`).
- So a bar is meaningless on a pay-as-you-go
  key, a local model, or any provider without
  a 5h/weekly quota: it shows consumption vs
  a made-up cap.

## Evidence: pi exposes no limit to extensions

Verified against installed pi:

- `Model` (`@earendil-works/pi-ai` types):
  `id, name, api, provider, baseUrl,
  reasoning, input, cost, contextWindow,
  maxTokens, headers?, compat?`. No
  `limits`, `plan`, `rateLimit`, `quota`,
  `subscription`.
- `ExtensionContext`: `model`,
  `modelRegistry`, `getContextUsage()`
  (`tokens, contextWindow, percent` only).
  No `getRateLimits()`, no headers.
- `AssistantMessage.usage`: `input, output,
  cacheRead, cacheWrite, totalTokens, cost`.
  No rate-limit headers.
- `StreamOptions.onResponse` exists in
  pi-ai, but pi core owns streaming; it is
  not surfaced in `ExtensionContext`.

Provider limits live elsewhere:

- Anthropic: `x-ratelimit-*` headers on API
  responses (RPM/ITPM/OTPM); Claude Code
  5h/weekly limits are subscription quotas
  in the Claude dashboard, not API headers.
- OpenAI/Codex: `x-ratelimit-*` headers
  (requests/tokens) plus a Codex usage API
  and plan dashboards (5h/weekly, plan-only).

## What already works (no new code)

Replace-by-id hides a built-in:

```json
{ "customBars": [
  { "id": "h5", "label": "5h", "source": "h5", "visible": false },
  { "id": "week", "label": "wk", "source": "week", "visible": false }
]}
```

`resolveCustomBars` drops `visible: false`
before replace-by-id (`extensions/custom-bars.ts:81`),
so `statusMeterLines` renders no `5h`/`wk`
segment. Energy is unaffected.

Gap: no first-class `bars.show` /
`bars.enabled` toggle, and no way to know
*automatically* whether the model has limits.

## Options to decide

1. **Manual only (cheap):** add
   `bars.enabled: { energy, h5, week }` or
   document `visible: false` above as the
   canonical disable. No detection.
2. **Heuristic:** hide when `ctx.model` is
   `undefined`, local (`baseUrl` localhost),
   or `contextWindow`/`cost` absent. Still
   wrong for subscription models.
3. **Pi feature (correct):** pi exposes
   `Model.limits?: { fiveHour?, weekly? }`
   (or `ctx.getRateLimits()`) populated from
   response headers / provider usage APIs,
   plus a `rate_limits` event. Then bars
   auto-hide when absent, with a manual
   override in `neopokepetpi.json`.
4. **Poll provider APIs:** extension reads
   API keys from `~/.pi/agent/settings.json`
   and polls Anthropic/OpenAI usage
   endpoints. Fragile, key-handling, no
   Codex weekly endpoint guarantee.

## Acceptance (spike done when)

- [x] Option (4) picked instead of (3):
      poll Anthropic/Codex usage APIs
      (L1, `docs/plans/limit-polling.md`).
- [x] Schema updated with `bars.enabled`
      (L6): `auto` shows a window only
      when polled/last-good data exists;
      `true` forces both, `false` hides
      both. No new config keys.
- [x] Demo: `demo.png` (L7, fixtures)
      shows polled 42%/7% with both
      bars, then a 5h-only poll with
      the weekly bar hidden; tests
      cover local-model/no-data `auto`
      hiding both bars.

## Out of scope

Implementing any of 1-4; changing
`cap5h`/`capWeek` semantics.
