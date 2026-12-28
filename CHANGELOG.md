# Changelog

## 0.2.58 - Native left/right beside image

- Native kitty `left`/`right` now zip the image
  sequence and status lines on one row instead of
  falling back to the `below` stack (iTerm2 only).

## Unreleased - `running` messages and typecheck gate (#6)

- Added a `running` array to `MESSAGES` so every `Mood` has
  message lines, and mapped the `running` mood to the `running`
  Petdex state.
- Added `typescript` and `tsconfig.json`, plus a `typecheck`
  script (`tsc --noEmit`) over `extensions/` and `tests/`.

## Unreleased - Electron trust boundary (#2, #3)

- Sandboxed the Electron renderer (`sandbox: true`), fixing the
  `chrome-sandbox` helper to setuid-root before launch and falling
  back to `--no-sandbox` only when that fix fails.
- Authenticated the loopback server with a per-launch token, made
  `/action/feed` `POST`-only, restricted CORS/origin to the local
  `file://` renderer, and added a `default-src 'self'` CSP plus
  `setWindowOpenHandler`/`will-navigate` guards.
- Schema-validated SSE `JSON.parse` and strict digit-only port
  parsing; wired `/action/feed` and `closeWindow` from the
  renderer and deleted the dead `/state` endpoint.
- Bumped `electron` to `>=42.11.16` and `sharp` to `>=0.35.5`
  (regenerated lockfile; `npm audit` is clean for both).
- Review fixes: `chown` before `chmod 4755` so the setuid bit
  survives, byte-length token comparison, per-restart token
  rotation, origin checks on `/events` and `/spritesheet`,
  header-only `/action/feed` token, complete SSE schema,
  navigation pinned to `index.html`, and `object-src`/`base-uri`
  `none` in the CSP.

## Unreleased - Security inputs (#1, #4, #5)

- Validate Petdex slugs (`^[a-z0-9-]+$`) and resolve them inside
  their root before any delete, install or load; validate
  `spritesheetPath` as relative, `..`-free, `.webp`/`.png`.
- Invoke `npx` via `execFileSync` with an argv array in
  `extensions/petdex.ts` and `scripts/cli.js`.
- Require `/pet kill` arguments to be digits, `>= 2`, and not
  the current process or its parent.
- Containment-resolve `path.txt` inside Electron's `dist`,
  write the PID file with `O_EXCL`/0600, re-verify companions
  with `isPokepetCompanion()` before killing, and
  `basename()`-check native-cache filenames.



## 0.2.57 - Surge decay, Electron bar & tier

- Surge decays 4× faster (surge-first) in live tick and
  saved-state decay; the Electron window shows a gold
  surge segment past 100; `feedTier` gains `surge` (>100)
  with `FULL POWER++!` in feed and combo lines.


- Added a `running` array to `MESSAGES` so every `Mood` has
  message lines, and mapped the `running` mood to the `running`
  Petdex state.
- Added `typescript` and `tsconfig.json`, plus a `typecheck`
  script (`tsc --noEmit`) over `extensions/` and `tests/`.

## 0.2.56 - Surge energy

- Energy past the full 100 bar is surge: combos (e.g.
  Maximum Tomato plus another food) can reach 200, with
  golden (256:220) cells appended past the full bar in
  the meter and the feed fanfare. Single feeds still
  max at 100.

## 0.2.55 - Feed combos, hungry nudge & housekeeping (S1-S8)

- Feed combos stack two quick feeds; Maximum Tomato pair
  shouts `MAXIMUM TOMATO MAXIMUM`. Hungry nudge notifies
  once below 10 energy and naps below 5 until fed.
- Test `HOME` isolation, CI actions on Node 24, sorted
  CHANGELOG. Integration on `main`.

## 0.2.54 - CI actions Node 24 (S6)

- Re-verified `actions/checkout@v5` and `actions/setup-node@v5`
  in `lint.yml` and `publish.yml` (bumped in `bccd1cf`):
  both actions' `action.yml` declare `runs.using: node24`
  (no workflow change needed).

## 0.2.53 - Maximum Tomato combo (S2)

- Exactly two Maximum Tomatoes in a feed combo shout
  `MAXIMUM TOMATO MAXIMUM (Kirby)` in the bubble and notify
  (keyed by name/emoji via `isMaximumTomatoPair`); three,
  or Maximum Tomato with another food, stay generic.

## 0.2.52 - Hungry nap until fed (S4)

- Below 5 energy `tick` forces `sleep` and suppresses
  idle/guard transitions until a feed raises energy to
  the threshold, waking the pet to `happy` (single and
  combo feeds share `napWakeMood`); tests cover decay
  into the nap and waking on a combo feed.

## 0.2.51 - Test isolation (HOME race, guard)

- Added a guard asserting every `tests/*.test.ts` imports
  `tests/helpers/home.ts` before any static extension import,
  and isolated `tests/changelog.test.ts` (added after the
  original HOME-isolation fix). Verified 5 consecutive
  `npm test` runs at 333/333, plus typecheck.

## 0.2.50 - Feed combos (S1 attempt 3)

- Feed combos (core, `0.2.33` in the original plan) landed
  as `0.2.36`/`0.2.44`; this attempt freezes the clock in
  the 3000 ms combo-window edge test so it cannot flake
  when a real clock tick makes the diff 3001 ms.

## 0.2.49 - Integration (S8)

- Fixed the flaky `workingVoices` test (400 picks instead of
  40, so an 8-line pool is sampled reliably) after CI Lint
  failed on `ac22da9`; all slices on `main` with `npm test`,
  `npm run lint` and `npm run typecheck` green.

## 0.2.48 - Test isolation (HOME race, guard)

- Strengthened the `home-isolation` guard to cover the
  static-import-first path: `tests/helpers/home.ts` is imported
  before `extensions/state.ts`, asserting `saveState()` lands
  under the isolated `HOME`. Verified 8 consecutive `npm test`
  runs at 329/329, plus lint and typecheck.

## 0.2.47 - Integration (S8)

- All slices (feed combos, Maximum Tomato combo, hungry
  nudge notify/nap, HOME test isolation, CI Node 24,
  CHANGELOG order) merged on `main`: `npm test` 328/328,
  `npm run lint` and `npm run typecheck` green. The
  duplicate 0.2.43 release-bump pair was deduplicated
  at 0.2.44; this bump supersedes it.

## 0.2.46 - CHANGELOG order (Unreleased on top)

- Moved the `## Unreleased` sections above all released
  `## X.Y.Z` sections (entry text unchanged) and extended
  the guard test in `tests/changelog.test.ts` to assert
  their position.

## 0.2.45 - CI actions Node 24 (re-verified)

- Re-verified `actions/checkout@v5` and `actions/setup-node@v5`
  in `lint.yml` and `publish.yml`: both actions' `action.yml`
  declare `runs.using: node24` (no workflow change needed).

## 0.2.44 - Feed combos fix (S1 attempt 2, deduplicated)

- Removed the duplicate 0.2.42 entry (same fix, already
  recorded at 0.2.43) after parallel release commits raced.

## 0.2.43 - Hungry nap until fed (wake fix)

- A feed that leaves energy below 5 leaves the pet napping
  (`sleep`); it wakes to `happy` only once a feed raises
  energy to the nap threshold.

## 0.2.41 - Maximum Tomato combo

- Exactly two Maximum Tomatoes in a feed combo shout
  `MAXIMUM TOMATO MAXIMUM (Kirby)` in the bubble and notify
  (end-to-end via `feedPetResult` and `/pet feed`);
  three or Maximum Tomato with another food stay generic.

## 0.2.40 - Test isolation (HOME race)

- Isolated `HOME` per test file via shared `tests/helpers/home.ts`,
  so parallel `node --test` children no longer race on the real
  `~/.pi/agent`.

## 0.2.39 - CHANGELOG order

- Sorted every `## X.Y.Z` section descending by semver (entry text
  unchanged) and added a guard test in `tests/changelog.test.ts`.

## 0.2.38 - CI actions Node 24

- Bumped `actions/checkout` and `actions/setup-node` to `@v5`
  in `lint.yml` and `publish.yml`; both actions' `action.yml`
  declare `runs.using: node24`.

## 0.2.37 - Hungry nudge: nap until fed

- At energy below 5, `tick` forces mood `sleep` and stays
  asleep across ticks until a feed raises energy above
  the threshold, waking the pet to `happy`.

## 0.2.36 - Feed combos

- Two `/pet feed` calls within 3 s of the first stack into one
  combo line listing both foods; energy from both feeds applies,
  and a feed outside the window or after a combo starts fresh.

## 0.2.35 - Hungry nudge: notify once

- When energy falls below 10, `tick` fires exactly one
  hungry notify, latched until energy recovers to >= 20
  or a feed occurs. Idle hints below 20 are unchanged.

## 0.2.34 - Maximum Tomato combo

- Two Maximum Tomatoes in a feed combo shout `MAXIMUM TOMATO
  MAXIMUM (Kirby)` in the bubble and notify; Maximum Tomato
  with any other food uses the generic combo line.

## 0.2.32 - One-line feed messages

- `/pet feed` fanfare is now a single tasteful, playful line
  (food, amount, energy and pairing); bubble lines shortened
  to match. The bubble no longer repeats in the notify.

## 0.2.31 - Human menu & Maximum Tomato

- 16 more popular foods (taco, pizza, burger, sushi, ramen, …),
  each with its own energy amount and a perfect pairing shown in
  the fanfare. Named foods use their food's emoji in the notify
  and bubble. `/pet feed maximumtomato` is 100 — Kirby tradition.

## 0.2.30 - Named feed foods

- `/pet feed berry` (and `donut 50`, `50 donut`, `Oran Berry`, …)
  picks the fanfare food instead of a random one; amount stays
  optional and still persists when given. Unknown/duplicate words
  error without feeding or writing.

## 0.2.29 - Feeding fanfare

- `/pet feed` now celebrates: tiered emoji bubble lines (nibble →
  legendary) with a random food, plus a multi-line notify with
  before → after energy and a ▰▱ bar. Hungry idle lines got emoji
  too. `feedPetResult` reports amount/before/energy/food;
  `feedPet` keeps returning just the final energy.

## 0.2.28 - /pet argument autocompletion

- `/pet` now completes subcommands and aliases, plus
  first-argument values (`style`, `size`, `dialog`,
  `limit`, `zoom`, `awake`, `choose`, `uninstall`).

## 0.2.27 - Release lint fixes

- Lint clean; polled limits (L1-L7).

## 0.2.25 - Polled provider limits (L1-L7)

- 5h/weekly bars poll Anthropic/Codex
  usage APIs every 5 minutes (auth via
  pi OAuth), fall back polled →
  last-good → heuristic, and hide per
  window in `bars.enabled: "auto"`
  when a window has no data. No new
  config keys; no notify on poll
  failure. Fresh `demo.png` shows
  polled 42%/7% and a hidden weekly
  bar; spike acceptance checked.

## 0.2.24 - SPIKE bars.enabled auto-detection

- `bars.enabled`: `"auto"` (default) shows 5h/weekly
  only for OAuth anthropic/openai-codex models;
  `true`/`false` override. Energy always shows.
  Schema + README updated; issue #50.

## 0.2.23 - Tracked config example + JSON Schema

- Tracked `neopokepetpi.json` at the repo root: the
  complete example from `README.md`, with a
  `$schema` pointer. Copy it to
  `~/.pi/agent/neopokepetpi.json` to start.
- Added `neopokepetpi.schema.json` (JSON Schema
  2020-12, `$id` on the raw GitHub URL) for
  editors and agents: every key, enum, bound and
  default. `tests/schema.test.ts` validates the
  example with `ajv` and resolves it through the
  config loader.

## 0.2.22 - S7: integration, docs, demo

- Full `neopokepetpi.json` config reference in
  `README.md`: every key, default, bound and
  precedence (argument > config > default),
  including a complete example. Fresh
  `demo.png` captured from the real
  `statusMeterLines`/`orderPetLines` render, with
  the header line added manually: per-bar hues
  (not a single `accent`), `cost` and `1h`
  custom bars, side (`right`) dialog.

## 0.2.21 - S6 fixes: bar values

- Energy segments render through `themedBar`, honouring
  pct/cap, glyphs and thresholds; `energy`/`costWeek`
  cells fall back to the energy/week cells. The 30-day
  window bound is single (`MAX_WINDOW_MINUTES`): config
  drops larger windows, `customBarValue` clamps. Cost
  bars without a cap show `pct` 0, not 100.
- `boundedString` strips C1/bidi chars from labels and
  glyphs; `resolveCustomBars`/`customBarValue` validate
  window/cap/cells/glyphs/thresholds bounds. Production
  `render()` passes a UI-notify warn sink to every
  `statusMeterLines()` call site.

## 0.2.20 - S6: declarative custom bars

- Added `customBars` in `neopokepetpi.json`, rendered
  through `themedBar`: `energy`/`h5`/`week` ids replace
  the built-ins, others append in order. Per-bar
  `window` (minutes) and `cap` override the 5h/weekly
  window and `/pet limit` caps from local logs; cost
  bars show `$`. Rows hold three bars and overflow
  wraps to a second meter row; unknown `source`
  skips with a warning.

## 0.2.19 - S5 fixes

- `loadConfig` clamps `zoom` to `0.5`–`2.0` step `0.1`
  (`3` → `2.0`, `1.55` → `1.6`, `0.1` → `0.5`) instead of
  falling back to `1.0`. The native disk-cache key now
  includes preset and zoom, and `readCachedPet` validates
  zoom, the size enum and bounded columns/rows/frames.
- Documented that the Electron window ignores `zoom`
  (out of scope) and fixed the gate description: large
  art iff preset × zoom ≥ 2.

## 0.2.18 - S5: numeric zoom on presets

- Kept `small`/`large` presets and added `zoom`
  `0.5`–`2.0` (step `0.1`) in `neopokepetpi.json`
  plus `/pet zoom <n>` (clamp, persist).
  Effective size is preset × zoom through
  `nativeImageBudget`, the ANSI renderer
  target/maxRows, the ASCII large-art gate,
  and every cache key. `zoom: 1.0` is exactly
  v0.2.10.

## 0.2.17 - S4: dialog placement and position

- Added `extensions/dialog.ts`: `dialog.placement`
  (`aboveEditor`/`belowEditor`, the only
  `setWidget` values) × `dialog.position`
  (`above`/`below`/`left`/`right` relative to
  the pet, inside one widget). All `setWidget`
  sites use the config; default is
  `belowEditor` + `below` (today's behaviour).
- `left`/`right` join pre-rendered status lines
  beside the pet art into one `Text` row set;
  native images have no pi-tui row primitive,
  so native `left`/`right` fall back to `below`.
- `/pet dialog <pos>` sets both axes from one
  preset (`above`/`below`/`left`/`right`/
  `aboveEditor`/`belowEditor`) and persists
  them in `neopokepetpi.json`.

## 0.2.16 - S3 fixes: pack security bounds

- `boundedString` strips control chars; pack lookups use
  `Object.create(null)`/`hasOwn` and drop `__proto__`/
  `constructor` keys; packs filter before capping;
  inner keys are bounded and `workingPool` caches by
  slug + bounded pack voices.

## 0.2.15 - S3 fixes: wire intent lines

- `index.ts` intent `run`/`ok`/`fail` lines now go through
  `pet-controller` `intentRunLine`/`intentOkLines`/
  `intentFailLines`; slug comes from `isPetdexStyle()`
  only, with one `loadConfig()` per call site.

## 0.2.14 - Per-pet message packs (S3)

- Added `messages.pets[slug]` in `neopokepetpi.json`
  (slug = `asciiPetKey` or `imagePetSlug`), overriding
  mood lines, `workingVoices`, time buckets and
  intent `run`/`ok`/`fail`, with per-field fallback
  to generic `content.ts` lines; empty arrays fall
  through and unknown slugs use generic.
- `idlePool`, `setMood` and `setWorkingLine` resolve
  the active slug's pack; `content.ts` exposes
  `moodLines`, `timeLines`, `intentRun`/`Ok`/`Fail`
  resolvers. No new files in `~/.pi`.

## 0.2.13 - S2 fixes: colours, theme cache, render signature

- `rgbTo256` uses the gray divisor 10 and system 0-15
  colours; colour primitives are clamped and `bar()`
  caps cells at 1-48 and strips control chars from glyphs.
- Default `bars.colors` for energy/h5/week is `"accent"`;
  unresolvable colours fall back to threshold/`dim`;
  middle thresholds map to `226`, a single one to `214`.
- Theme files are validated (string `vars`/`colors`, size
  caps, non-object defaults), cloned on return, and
  `resolveLiveTheme` caches by name + file mtime with a
  `ui.theme`-only fallback. `themedBar` is exported and
  the cheap signature includes live-theme mtime and
  `COLORTERM`/`TERM`/`NO_COLOR`.

## 0.2.12 - Themed, configurable bars (S2)

- Added `extensions/theme.ts`: OKHSL/hex/256 colours, `colors`
  alias → `vars` resolution, live `getTheme`/`theme` source,
  mtime-cached theme files, truecolor vs 256 detection.
- `bar()`/`statusMeterLine()` take resolved `bars` config
  (glyphs, cells, thresholds, per-bar colours); config beats
  theme. No-config output is byte-identical to v0.2.10.

## 0.2.11 - Configurable feed amount (S1)

- Added `~/.pi/agent/neopokepetpi.json` config (loader, per-field
  fallback, atomic writer; unknown keys ignored).
- `/pet feed <n>` feeds `n` (clamped 0–100) and persists it;
  bare `/pet feed` uses `feed.amount` (default 30). Non-numeric
  values error without feeding or writing.

## 0.2.10 - CI fix (deterministic `ps` test)

- Made the `getSystemProcesses` perf test deterministic by stubbing `ps`
  via `PATH` with canned output, so it passes on runners with no
  matching `node` processes. Production code unchanged.

## 0.2.9 - Performance review fixes (QA, security, architecture)

- Fixed all QA, security and architecture review findings from
  `cdf62ea..3f7534b` (#35-#49): content-hashed pet cache, contained
  native frames, bounded chunked reads, quantised broadcast, TTL
  manifest/sprite memos and lazy process scans.

## 0.2.8 - Review fixes (QA, security, architecture)

- Fixed QA, security and architecture review findings: content-keyed pet
  cache, capped downloads, one command table and one `working` contract.

## 0.2.7 - Slices S7-S14 (#7,#15-#20,#22,#24-#34)

- S7: split `index.ts` god-file into `pet-controller.ts`, `render.ts`,
  `commands.ts` and `terminal-sprite.ts` (wiring only, behaviour unchanged).
- S8: shared `petdex-atlas.ts`, one sway/eye contract, bounded caches/log.
- S9: keep validated `spritesheetPath`; fetch timeouts everywhere.
- S10: pet/personality/companion caches, shared `feedPet()`, incremental
  usage scan, capped `ps` collection.
- S11-S14: handler tests, CLI `--help`/`--version`/`list`/`remove` and
  derived `/pet help`, configurable Electron window + reduced-motion,
  CI tests, refreshed README and contributor scaffolding.

## 0.2.3 - Stop replaying old development releases on startup

- Fixed pi showing the entire pre-npm `1.x` history as new changelog entries
  on every session start. pi compares numeric `##` headings against the
  last-seen package version, and `1.7.0` is greater than `0.2.2`, so those
  entries never stopped looking new.
- Moved the `1.7.0` through `1.0.0` entries under a `## Previous versions`
  section as `###` headings, which pi ignores, and removed the duplicate
  trailing `0.1.0` entry. The full changelog is still included in the
  published package.

## 0.2.2 - Correct scoped package name in install docs

- The install instructions in the README now use the slash form
  (`npm:@eldermael/neo-pokepet-pi`) for the scoped package name. No
  runtime behavior changes.

## 0.2.1 - Declare `@earendil-works/pi-tui` as a peer dependency

- Pi supplies `@earendil-works/pi-tui` to extensions, so it must be
  declared in `peerDependencies` with a `"*"` range instead of
  `dependencies`. A bundled copy could bypass Pi's extension module
  mapping and create duplicate runtime modules, which made pi warn
  on load. No runtime behavior changes.

## 0.2.0 - CI publishing via OIDC trusted publishing

- No user-facing changes. This release verifies the new release path:
  `publish.yml` now publishes from GitHub Actions using OIDC trusted
  publishing (`id-token: write` + npm trusted publisher) instead of a
  stored `NPM_TOKEN` secret. Only pushes to `main` trigger it, and the
  npm-side trust is bound to this exact repo and workflow file.
- The published tarball carries an npm provenance attestation.

## 0.1.0 - Initial npm release

- First public release of `@eldermael/neo-pokepet-pi` on npm.
- Publishes the full pet companion: classic ASCII pets and Petdex
  image pets that live below your editor and react to tools, tests,
  commits, PRs, reviews, subagents, model swaps and more.
- Tagged `pi-package` so it is discoverable in the [pi.dev package
  gallery](https://pi.dev/packages); install with
  `pi install npm:@eldermael/neo-pokepet-pi`.
- All features from the 1.7.x development line ship in this release,
  including in-terminal sprite mode, rolling usage bars, and the
  Electron desktop companion.
- Versioning restarts at 0.1.0 for the npm release line; the 1.x
  entries below document the prior development history.

## Previous versions

### 1.7.0 - In-terminal sprite mode + rolling usage bars

### Added

- `/pet style terminal` - render the animated Petdex sprite INSIDE the terminal widget (the same spot where the ASCII pet loads), with no desktop window. Cross-terminal by design with graceful degradation:
  - **Kitty / Ghostty / WezTerm / iTerm2** -> crisp native PNG (parity with the desktop window).
  - **GNOME Terminal, Windows Terminal & other truecolor terminals** -> truecolor ANSI half-block sprite.
  - **macOS Terminal.app / no-truecolor terminals** -> falls back to the ASCII roster pet instead of emitting garbled color.

  The sprite is kept compact (~3 rows tall) and the energy + 5h + weekly bars render on a single line. Same mood->action animation states as the desktop companion.
- Rolling usage bars beneath the energy/food bar showing token consumption over the last 5 hours and last 7 days, color-coded (green/amber/red) with cost.
- `/pet limit` to view usage and `/pet limit 5h <n>` / `/pet limit week <n>` to set caps (accepts `10m`, `50m`, `1.5b`, or raw numbers). Caps persist in `pokepet-state.json` (defaults 10M / 50M tokens).

### Notes

- Usage is read from pi's own session logs under `~/.pi/agent/sessions` (per-message tokens + cost), cached ~60s. Anthropic/OpenAI's real weekly & 5-hour subscription limits are not exposed to pi extensions, so these bars track your measured usage against your configurable caps rather than the provider's remaining quota.

### Internal

- Re-wired the previously dormant native/ANSI Petdex terminal renderers into the render path behind the new `terminal` style.
- Added `extensions/usage.ts` plus tests for cap parsing, token formatting, and rolling-window bucketing.

### 1.6.4 - Linux companion fixes (duplicate windows & always-on-top)

- Fixed two Electron companion windows appearing in a single terminal on Linux. The companion is spawned detached so it survives the agent, but when pi exited uncleanly (terminal closed, SIGKILL, crash) `session_shutdown` never ran to kill it, leaving an orphan window that stacked with the next session's window. The manager now records the live companion's PID in `~/.pi/agent/pokepet-electron.pid` and, once at startup, reaps a verified leftover pokepet window before spawning a new one. The PID is validated against the companion's `main.cjs` path so a recycled PID is never killed, and reaping only runs at startup so two genuinely concurrent pi sessions don't fight over one window.
- Fixed the companion never staying above other apps on Linux/Wayland. On a Wayland session (e.g. GNOME) Electron defaulted to the native Wayland backend, where the protocol has **no way for a client to request always-on-top or to position itself** — so `setAlwaysOnTop()` was a silent no-op and the window couldn't anchor bottom-right. The companion is now spawned with the **X11/XWayland** backend forced (`--ozone-platform=x11` as a real launch arg plus stripping `WAYLAND_DISPLAY` from the child env), which Mutter/KWin honor for `_NET_WM_STATE_ABOVE` and client geometry. (Setting the switch from inside `main.cjs` was too late — Ozone had already picked a platform.)
- Strengthened always-on-top once on XWayland: the window marks itself visible on all workspaces (including fullscreen) and re-asserts on-top on a light interval and on every `blur`, so the WM can't quietly demote it after a focus change or a fullscreen app. Re-assertion runs on Linux only; macOS/Windows honor it once.
- Hardened window creation against a rare double-create and cleaned up the always-on-top guard timer when the window closes.

### 1.6.3 - Self-healing Electron runtime, Linux window fixes & CLI aliases

- Fixed the `Electron binary not found` error spam on fresh installs. Because pi installs extensions with `npm install -g --ignore-scripts`, Electron's binary download postinstall never ran, so the companion window could not launch (most visible on Linux). The extension now provisions the runtime itself at first use.
- Added a self-healing Electron bootstrap: on first image-mode launch the extension verifies the real binary (via `path.txt`, not just the `.bin` shim), and if it is missing, downloads it once in the background using Electron's own installer (with an `npm install electron --no-save` fallback). It forces `ignore-scripts=false` so it works even when the user's npmrc disables scripts.
- Added a live ASCII fallback for image mode: while Electron is installing, on headless/SSH/WSL sessions (no `DISPLAY`/`WAYLAND_DISPLAY`), or if setup fails, the terminal always shows an animated pet instead of erroring.
- Replaced the repeated `Electron binary not found` logging with single, transition-based user notifications (setup started / ready / failed).
- Added `/pet setup` (alias `/pet repair`) to install or repair the Electron runtime on demand, and surfaced an `Electron Runtime` line in `/pet status`.
- Moved `electron` from devDependencies to dependencies so the downloader ships with every install and the runtime auto-recovers after each `pi update`.
- Fixed the Electron companion spawning but never appearing on Ubuntu/Linux. npm-installed Electron's `chrome-sandbox` is not setuid-root, which crashed the renderer on launch; the window now launches with `--no-sandbox` (safe — it only loads local content). Added `--enable-transparent-visuals` and deferred the first paint so the transparent, frameless widget actually renders on X11 instead of showing nothing.
- Scoped the macOS-only `type: "panel"` window flag to macOS, since it prevented some Linux window managers from mapping the window at all.
- Added crash-loop protection: if the window dies within seconds twice (e.g. missing system libs like `libnss3`/`libgbm`), the pet falls back to ASCII and reports the reason in `/pet status` instead of relaunching on every render.
- Added a `pi-pet` CLI alias alongside `pi-pets` and `pi-pokepet`. Note: `npx` resolves by package name, so the canonical install-a-pet command is `npx pi-pokepet add <slug>`; the `pi-pet`/`pi-pets` aliases work when the package is installed locally.

### 1.6.2 - Electron Companion, Personalities, & Smart Notifications

- Added a transparent premium Electron companion window with a floating glassmorphic speech bubble for image style pets.
- Implemented deterministic buddy personality stats (Chaos, Curiosity, Snark) and rarity tiers (Common, Rare, Legendary) calculated from slug and nickname.
- Added smart task notifications (red/green glowing speech bubble and custom states) for build and test completions/failures.
- Added fallback installation of community pets using `npx -y codex-pets add <slug>`.
- Added `/pet uninstall <slug>` command to delete an installed pet and its assets from disk.
- Added `npx pi-pets add <slug>` and `npx pi-pokepet add <slug>` command-line binaries to download and install pets directly from the terminal.
- Fully integrated all 9 spritesheet animation states (idle, runRight, runLeft, wave, jump, failed, waiting, running, review).
- Implemented low energy click reaction (sad/flat failed animation and frantic vertical bounce with hurting quotes).
- Resolved global manifest cache pollution bug during testing by isolating `MANIFEST_CACHE_FILE` to `PI_POKEPET_PETDEX_DIR` when set.

### 1.6.0 - Native Petdex image rendering

- Added a native Petdex renderer that extracts full sprite-sheet frames as PNGs
  and renders them through Pi's TUI `Image` component on Kitty/iTerm2-compatible
  terminals.
- Preserved the full Petdex frame box for native image pets so small and large
  modes scale display size without cropping sprite content.
- Added native frame caching under
  `~/.pi/agent/pokepet-cache/petdex-native/<slug>/<hash>/`.
- Kept the ANSI truecolor half-block renderer as the fallback for terminals
  without Pi native image support, including Windows Terminal in this version.
- Moved ASCII and ANSI fallback output to component widgets so large pets are not
  cut off by Pi's plain string-widget line cap.
- Increased ANSI fallback detail budgets for small and large Petdex pets now
  that fallback rendering is no longer constrained by the plain string-widget
  cap.
- Changed `NO_COLOR` behavior so native image rendering still works when
  available; only ANSI fallback color output is blocked.
- Added native renderer/widget tests for PNG extraction, Kitty/iTerm2 image
  sequences, unsupported-terminal fallback detection, and display budgets.
- Added `@earendil-works/pi-tui` as a direct runtime dependency.

### 1.5.0 - Petdex image pets

- Added `/pet` as the new command surface and removed `/pokemon` registration.
- Added Petdex image mode with `/pet style image`, local `~/.codex/pets`
  discovery, `/pet gallery [query]`, and `/pet install <slug>`.
- Added ANSI truecolor half-block rendering for Petdex 8-column x 9-row sprite sheets, with
  cached frame conversion under `~/.pi/agent/pokepet-cache/petdex/`.
- Improved Petdex render clarity by cropping transparent sprite padding and
  using nearest-neighbor scaling instead of smooth downsampling.
- Prevented pet truncation by making Petdex frame width responsive to the
  current terminal, wrapping status text, and falling back from large ASCII art
  to compact ASCII art when the terminal is too narrow.
- Added a row budget for Petdex image pets so tall sprites like `steve-jobs`
  and `noir-webling` fit inside Pi's below-editor widget instead of being
  clipped vertically.
- Preserved the original Pokemon ASCII roster behind `/pet style ascii`, with
  the existing compact and large modes.
- Migrated persisted state from legacy `monKey` to `style`, `asciiPetKey`, and
  `imagePetSlug`.
- Added tests for Petdex metadata validation, sprite rendering, mood mapping,
  state migration, and mocked gallery install.

### 1.4.1

- Replaced the generic working-line text with pet-aware, repo-aware messages so Pi feels more like a playful coding companion during active work.
- Improved contrast on the working/status text so it reads more clearly in the terminal UI.

### 1.4.0 — detailed mode

### Added

- **`/pokemon large` — detailed art mode.** Switch the footer pet from the
  compact 3-line sprite to big, hand-drawn, fully animated line art. The default
  stays compact, so existing behavior is unchanged — large is strictly opt-in.
  - `/pokemon large` enlarges your current partner.
  - `/pokemon large <name>` switches to and previews a specific Pokémon.
  - `/pokemon small` (alias `compact`) returns to the compact pet.
  - `large`/`big` and `small`/`compact` aliases both work.
- **Detailed sprites for all 7 Pokémon**, each 15–16 lines with distinctive,
  recognizable features: Pikachu (ears, cheeks, zig-zag tail), Charmander
  (snout, belly, flame tail), Squirtle (hexagon shell, curled tail), Bulbasaur
  (ears, wide smile, back bulb), Eevee (fox ears, fluffy ruff, bushy tail),
  Jigglypuff (round body, hair curl), Psyduck (three sprigs, hands-to-head).

### Behavior

- Detailed mode reuses the **same** `tick()`→`render()` animation loop, mood
  eyes, energy-gated sway, and accents as the compact sprite, so it blinks,
  bobs (working), dances (happy), jitters (panic), naps with `z` (sleep), and
  stands guard with `☕` — identical to before, just bigger.
- Render size is tracked in `state.size` (`"small"` | `"large"`), defaulting to
  `"small"` each session.

### Compatibility

- Cross-terminal safe on **macOS, Windows, and Linux**: the body uses only
  box-drawing + ASCII characters (no wide emoji inside the art, which would tear
  column alignment), eye glyphs reuse the set the compact mode already ships,
  and `NO_COLOR` is honored.

### Internal

- New `extensions/sprites.ts` holds the large art map + animated frame builder.
- `extensions/mons.ts` now exports `EYES`, `WEAK_EYES`, and `THOUGHTS` so both
  the compact and detailed renderers share one animation vocabulary.

### 1.3.1

- Switch to secure, passwordless NPM OIDC Trusted Publishing to bypass 2FA safely.
- Enhanced release checks script to automatically bypass on pure CI/CD or chore Pull Requests.

### 1.3.0

- Added automated package version bump validation check.
- Added automated CHANGELOG.md modification verification check.

### 1.2.0 — keep-awake

- **Keep your system awake:** `/pokemon awake [reason]` stops the machine from
  sleeping while something runs in the background — cross-platform with no
  dependencies (macOS `caffeinate`, Linux `systemd-inhibit`, Windows
  `SetThreadExecutionState`). Release with `/pokemon sleep` (and the pet naps).
- The inhibitor is tied to pi's PID, so the lock auto-releases if pi exits or
  crashes — the system is never left awake forever.
- New vigilant **guard** mood (☕) shown while keep-awake is active; the pet
  refuses to sleep and a persistent `☕ awake` marker appears on the meter.

### 1.1.0 — reactive update

- **Real "thinking" mood:** splits the model stream by event type, so reasoning
  (`thinking_*`) now floats with a 💭 thought bubble — distinct from talking
  (`text_*`) and tool-call composing (`toolcall_*`).
- **Lively body animation:** beyond the eyes, the body now moves per mood —
  working bobs, happy dances side to side, panic jitters, thinking floats.
- **MCP reactions:** detects MCP tool calls (server-prefixed names like
  `firecrawl_*`, `linear_*`, and the `mcp` gateway) with their own line.
- **Accurate subagents:** subagent dispatch is now detected from the
  `subagent`/`task` tool call (was incorrectly firing on every prompt).
- **Feeding matters:** low energy droops the eyes, damps motion, and sends the
  pet to sleep sooner; full energy unlocks the wider, bouncier dance.
- **No more dozing mid-run:** the pet stays animated for the full duration of a
  long-running tool (bash/tests) instead of reverting to idle.

### 1.0.0 — final release

- README: full roster gallery showing every Pokémon's ASCII art with its type
  color, plus a colored banner image.
- Cross-platform: normalize Windows path separators in file-type detection so
  directory-based reactions (e.g. `tests/`) work on Windows as well as
  macOS/Linux. Uses only Node builtins — runs on macOS, Linux, and Windows.
