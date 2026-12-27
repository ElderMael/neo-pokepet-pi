# L1 research: provider limit endpoints

Status: research only. No code.
Date: 2026-12-27. Base: `d309e26`.
Plan: [limit-polling.md](limit-polling.md)
(L1). pi: `@earendil-works/pi-coding-agent`
0.77.0 (installed `node_modules/`).

## Verdict

| Provider | Endpoint | 5h | Weekly |
|----------|----------|----|--------|
| Anthropic | `GET /api/oauth/usage` | yes | yes |
| Codex | `GET /backend-api/wham/usage` | yes | yes |

Both are undocumented, internal
endpoints. Neither is a stable
public API. Polling is viable,
but version-sensitive.

## Auth source (pi)

`ModelRegistry.getApiKeyAndHeaders(model)`
(`model-registry.d.ts:71`) returns
`Promise<ResolvedRequestAuth>`:
`{ ok: true, apiKey?, headers? }` or
`{ ok: false, error }`. It resolves
`auth.json` first, then
`models.json` provider config,
auto-refreshing expired OAuth
tokens with a lock
(`auth-storage.js:getApiKey`).

`isUsingOAuth(model)` is
`authStorage.get(provider).type ===
"oauth"` — the gate already in
`render.ts:hasLimits()`.

Do **not** read `~/.pi/agent/
settings.json` (no keys there) or
`auth.json` directly: refresh,
locking, and fallback order are
lost. Prefer `getApiKeyAndHeaders`
per poll; it may return a bare
`apiKey` (no `Authorization`
header unless `authHeader: true`
in `models.json`), so build the
header from `apiKey`.

Fallback env vars only
(`env-api-keys.js`): Anthropic
`ANTHROPIC_OAUTH_TOKEN` then
`ANTHROPIC_API_KEY`; OpenAI
`OPENAI_API_KEY` — an OpenAI key
is **not** a ChatGPT/Codex token.

## Anthropic

- URL: `https://api.anthropic.com/
  api/oauth/usage`
- Method: `GET`. No body.
- Headers: `Authorization: Bearer
  <OAuth access token>`
  (`sk-ant-oat…` from pi OAuth;
  `x-api-key` is wrong here),
  `anthropic-version: 2023-06-01`.
  `Content-Type: application/json`
  is harmless, not required.
- Source: community-discovered
  (claude-code#27915); used by
  `claude-usage-bar` (`lib/app.py`).
  No official docs page.
- Response (shape, not a
  contract):

```json
{ "five_hour": { "utilization": 42,
    "resets_at": "2026-12-27T18:00:00Z" },
  "seven_day": { "utilization": 7,
    "resets_at": "2027-01-03T00:00:00Z" } }
```

  Some clients read `utilization`
  or `used_percentage`; both
  mean **used %** (0–100, not
  remaining). `resets_at` is an
  ISO-8601 UTC timestamp.
  `seven_day` may be absent or
  `null` (e.g. API-key plans);
  `five_hour` likewise. Extra
  model-specific windows
  (`seven_day_sonnet` etc.)
  appear in `/usage`; ignore
  them for L2–L5.
- Live proof (no real token in
  this repo): `curl` with
  `Authorization: Bearer test`
  returns `401` with
  `{"type":"error","error":{"type":
  "authentication_error","message":
  "Invalid bearer token"}}`.
  A 200 with a real OAuth token
  is **unverified here** — the
  only missing proof.

## Codex

- URL: `https://chatgpt.com/
  backend-api/wham/usage`
  (`openai/codex` `19f38c9`,
  `backend-client/src/client/
  rate_limit_resets.rs:
  rate_limit_status_url()`).
  Alias: `https://chatgpt.com/
  backend-api/wham/usage` vs
  `{base}/api/codex/usage` on
  non-`backend-api` hosts —
  pi's `baseUrl` is
  `https://chatgpt.com/backend-api`,
  so use the `wham` form.
- Method: `GET`. No body.
- Headers: `Authorization: Bearer
  <ChatGPT access token>` and
  `chatgpt-account-id: <id>`,
  decoded from the JWT claim
  `https://api.openai.com/auth`
  → `chatgpt_account_id` (pi:
  `openai-codex-responses.js:
  extractAccountId`). Optional
  `User-Agent: codex-cli`.
  `OPENAI_API_KEY` / `sk-…` does
  not work.
- Response:

```json
{ "plan_type": "plus",
  "rate_limit": {
    "allowed": true, "limit_reached": false,
    "primary_window": { "used_percent": 42,
      "limit_window_seconds": 18000,
      "reset_after_seconds": 3600,
      "reset_at": 1766906400 },
    "secondary_window": { "used_percent": 7,
      "limit_window_seconds": 604800,
      "reset_after_seconds": 86400,
      "reset_at": 1767513600 } },
  "credits": { "has_credits": true } }
```

  Map by `limit_window_seconds`:
  `18000` = 5h (primary),
  `604800` = 7d (secondary).
  Do not assume position alone:
  additional meters appear under
  `additional_rate_limits[]`.
  `used_percent` is used %,
  `reset_at` is epoch **seconds**.
  `rate_limit` may be `null`.
- Live proof: `curl` with
  `Authorization: Bearer test`
  returns `401` `{"detail":"Could
  not parse your authentication
  token. Please try signing in
  again."}`; `HEAD` returns
  `405` (`Allow: GET`).
  A 200 with a real token is
  **unverified here**.

## % semantics

Both are **used %** of the
window, 0–100. `remaining = 100
− used`. `limit_reached` /
`allowed: false` overrides the
percent. Values above 100 can
occur briefly (clamp, L2).
A missing window is absent,
not `0%`.

## Failure modes

- `401` = expired/invalid token;
  re-run `getApiKeyAndHeaders`
  (refresh). Do not retry blind.
- `429` = rate-limited (no
  documented limit; back off).
- `405` (Codex) = wrong method.
- Non-JSON / `null` window =
  absent window (L4).
- Token from `~/.codex/auth.json`
  or an OpenAI key silently
  fails on `wham/usage` — use
  pi OAuth only.
- Undocumented: field names,
  window set, and rate limits
  can change without notice.

## Fixtures

`tests/fixtures/limits/anthropic.json`
and `tests/fixtures/limits/codex.json`
are redacted, field-accurate
samples for L2–L5.

## Residual risks

- No live 200 proof (no secrets).
- Anthropic endpoint is
  community-only; official
  Admin APIs need `org:admin` /
  Admin keys pi does not hold.
- Field names may drift; L2
  must validate and fall back.

