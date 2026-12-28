# neo-pokepet-pi

A colorful pet companion for the [pi coding agent](https://pi.dev).

`neo-pokepet-pi` is a fork of
[pi-pokepet](https://github.com/djdiptayan1/pi-pokepet) that adds in-terminal
Petdex sprite mode (no Electron window needed). See
[Provenance](#provenance) below.

It lives below your editor and reacts in real time while pi thinks, talks, runs
tools, edits files, opens PRs, reviews code, compacts sessions, and more.

It has two visual styles:

- **Petdex image pets**: animated Codex-style sprite pets from
  [Petdex](https://github.com/crafter-station/petdex), rendered with Pi's
  native terminal image support when available and ANSI terminal pixels as a
  fallback.
- **ASCII pets**: the original compact and large terminal line-art roster.

## Install

```bash
pi install npm:@eldermael/neo-pokepet-pi
```

Try it for one run:

```bash
pi -e npm:@eldermael/neo-pokepet-pi
```

## Commands

```text
/pet                         status
/pet style image             use Petdex image companion (Electron window)
/pet style terminal          render the Petdex sprite inside the terminal (no window)
/pet style ascii             use the legacy ASCII roster (TUI only)
/pet setup | repair          install or repair the Electron companion runtime
/pet list                    list pets for the active style
/pet choose <id>             choose an installed Petdex pet or ASCII pet
/pet gallery [query]         search the public Petdex gallery
/pet install <slug>          download and select a Petdex / codex-pets gallery pet
/pet nick <nickname>         give it a nickname
/pet feed [n] [food]       restore energy (n sets the persistent default;
                            food e.g. berry, oran, donut — either order)
/pet dialog <pos>           set dialog placement + position (above|below|left|right|aboveEditor|belowEditor)
/pet limit [5h|week <n>]     show/set rolling token usage caps (e.g. 10m, 50m)
/pet awake [reason]          keep your system from sleeping
/pet sleep                   release keep-awake or make the pet nap
/pet stats                   productivity and bond dashboard
/pet status                  show server port, Electron PID, and runtime state
/pet ps | processes [query]  list active Pokepet or system-wide processes
/pet kill [pid]              kill Electron process or any system PID
/pet hide | show             toggle the terminal status widget
/pet help                    show all available commands
/pet size small|large       set pet size
/pet zoom <n>               set zoom 0.5–2.0 (step 0.1, persisted)
/pet caffeinate [reason]    alias for /pet awake
/pet remove | delete <slug> alias for /pet uninstall
/pet limits | usage         alias for /pet limit
```

`/pokemon` is no longer registered. Use `/pet style ascii` for the original
ASCII pets.

## Petdex Image Pets (Electron Companion)

When `/pet style image` is active, the extension runs a local HTTP/SSE server and launches a dedicated **Electron desktop companion**:

- **Premium UI**: A transparent, frameless, always-on-top window positioned in the bottom-right of your screen.
- **Glassmorphic Speech Bubble**: A floating, bobbing speech bubble above the pet's head showing status messages in real-time.
- **Click Reactions**: Clicking the pet triggers a happy jump animation override and makes the pet say a random coding/break/hydration quote.
- **Terminal Status Widget**: While in image mode, the terminal displays a clean, compact status text line showing nickname, energy, and state, keeping the terminal layout uncluttered.

Install one directly from the Petdex gallery:

```text
/pet gallery boba
/pet install boba
```

CLI also supports `list`, `remove <slug>`, `--help` and `--version`:

```bash
npx @eldermael/neo-pokepet-pi list
npx @eldermael/neo-pokepet-pi remove boba
```

Or install any Petdex/Codex pet directly from your system command-line terminal:

```bash
npx @eldermael/neo-pokepet-pi add boba
```

> `npx` resolves packages by their **package name**, so always use
> `npx @eldermael/neo-pokepet-pi add <slug>`. The `neo-pets` / `neo-pet`
> aliases only work as local commands once the package is installed (e.g.
> `neo-pet add <slug>`), not via a standalone `npx neo-pets`/`npx neo-pet`.

Then select it in pi:

```text
/pet style image
/pet choose boba
```

Energy persists across sessions in `~/.pi/agent/pokepet-state.json`.

The feed amount is configurable in
`~/.pi/agent/neopokepetpi.json` (`feed.amount`, default `30`).
Bare `/pet feed` uses that amount; `/pet feed <n>` feeds `n`
(clamped to `0`–`100`) and saves it as the new default.
Optionally name a food — `/pet feed berry`, `/pet feed donut 50`,
`/pet feed 50 donut` — to pick the fanfare food instead of a
random one. A named food alone uses its own amount (e.g. sushi 25,
taco 30, pizza 40); `/pet feed maximumtomato` is always 100, in
Kirby tradition. Unknown words error without feeding or writing. Unknown
keys are ignored and invalid values fall back per-field.

Energy past the full 100 bar is **surge**: a combo (e.g.
Maximum Tomato plus another food) can push energy to 200,
shown as golden cells appended past the full bar in the
meter and the feed fanfare, and as a golden segment in
the Electron window's energy bar. Single feeds still
max at 100. Surge decays 4× faster than base energy
(surge-first), so it drains before the full bar does.
Past 100 the feed tier is `surge` and the bubble shouts
`FULL POWER++!` instead of `FULL POWER!`.

Zoom keeps the `small`/`large` preset and multiplies it:
`zoom` in `neopokepetpi.json` (default `1.0`, step `0.1`,
clamped `0.5`–`2.0`) and `/pet zoom <n>` persist it.
Effective size is preset × zoom for native budgets, ANSI
target width/rows, and the ASCII large-art gate (large art iff
preset × zoom ≥ 2: `small` only at `2.0`; `large` at `1.0` and
above; `large` at `0.5`–`0.9` uses small art). `zoom: 1.0` is
exactly v0.2.10. The Electron window (`/pet style image`)
ignores `zoom` (out of scope): its size follows the window.

Bars are themed from the live pi theme (OKHSL `vars`, `colors`
aliases) and configurable per bar in `neopokepetpi.json`:
`bars.glyphs`, `bars.cells`, `bars.thresholds`, `bars.colors`
(theme-var name, hex, OKHSL, `"256:214"`/`"214"`, or a 256
number) and `bars.theme` (`"live"` or a theme name). The
default colour for every bar is `"accent"`, so the live
theme recolors the meter with no config. A config colour
beats the theme; an unresolvable colour falls back to
threshold/`dim`. Thresholds pick `84` below the lowest,
`214` for the lowest band, `226` for middle bands and
`203` at the highest (a single threshold maps to `214`).
Truecolor is used when `COLORTERM`/`TERM` advertises it,
else 256 colours. With no config the meter is
byte-identical to v0.2.10.

Custom bars are a `customBars` array in the same file,
rendered through the same themed bar:

```json
{
  "customBars": [
    { "id": "cost", "label": "cost", "source": "costH5", "cap": 10, "cells": 6 },
    { "id": "last-hour", "label": "1h", "source": "h5", "window": 60, "cap": 2000000, "cells": 6 }
  ]
}
```

Each entry needs `id`, `label` and `source`
(`energy`, `h5`, `week`, `costH5`, `costWeek`),
and may set `window` (minutes, up to 30 days,
ignored for `energy`), `cap`, `cells`,
`glyphs`, `thresholds` and `visible`. `window`
and `cap` override the 5h/weekly window and the
`/pet limit` caps per bar, still from local
session logs; cost bars show `$`. An entry with
`id` `energy`, `h5` or `week` replaces that
built-in; others append in array order. Rows
hold three bars and overflow wraps to a second
meter row, never drops. Unknown `source`
skips the bar with a warning. `bars.colors`
falls back by bar `id`, then by `source`.

Per-pet message packs live in `messages.pets` in the
same file, keyed by slug (`asciiPetKey` for ASCII
pets, `imagePetSlug` for Petdex pets):

```json
{
  "messages": {
    "pets": {
      "pikachu": {
        "mood": { "idle": ["pika idle"], "happy": ["pika happy"] },
        "workingVoices": ["pika voice"],
        "time": { "morning": ["pika morning"] },
        "intent": { "test": { "run": "pika running", "ok": ["pika ok"], "fail": ["pika fail"] } }
      }
    }
  }
}
```

`mood`, `workingVoices`, `time` and `intent`
(`run`/`ok`/`fail`) override the generic lines in
`content.ts` per field. Empty arrays fall through
to generic, and an unknown slug uses generic
entirely. Working lines fall back to the generic
`WORKING_BASE` plus the generic voice. Removing a
pack restores generic lines; no other file is
created.

Dialog placement and position are two axes in
`dialog` in the same file. `placement` is the
only `setWidget` value (`aboveEditor` or
`belowEditor`); `position` is relative to the
pet, inside one widget (`above`, `below`, `left`
or `right`). The default is `belowEditor` +
`below`. `/pet dialog <pos>` sets both axes
from one preset and persists them:
`above`/`aboveEditor` → `aboveEditor` +
`above`; `below`/`belowEditor` → `belowEditor`
+ `below`; `left`/`right` → `belowEditor` +
the side. `above`/`below` stack the status
lines over/under the pet art; `left`/`right`
join the pre-rendered status lines beside
the pet art into one row set. Native kitty
images zip the image sequence and status
lines on one row for `left`/`right`; iTerm2
images fall back to the `below` stack.

## Configuration: `neopokepetpi.json`

All S1–S6 settings live in one file,
`~/.pi/agent/neopokepetpi.json`. A tracked
complete example lives at the repo root:
`neopokepetpi.json` (copy it there to start),
and [`neopokepetpi.schema.json`](./neopokepetpi.schema.json)
(JSON Schema 2020-12) describes every key,
enum, bound and default for editors and agents.
It is
read on the next `render()` / command
(cached by mtime+size+inode); there is
no file watcher. Unknown keys are
ignored; an invalid value falls back
per-field, never whole-file. A file
larger than 1 MiB falls back to all
defaults. Precedence everywhere:
**argument > config > built-in default**.
Commands that write (`/pet feed <n>`,
`/pet zoom <n>`, `/pet dialog <pos>`)
rewrite this file atomically, keeping
other keys. `/pet limit` is the
exception: it writes the 5h/week caps
to `~/.pi/agent/pokepet-state.json`,
not here.

```json
{
  "feed": { "amount": 30 },
  "bars": {
    "glyphs": { "filled": "▓", "empty": "░" },
    "cells": { "energy": 4, "h5": 6, "week": 6 },
    "thresholds": [{ "pct": 70 }, { "pct": 90 }],
    "colors": { "energy": "accent", "h5": "accent", "week": "accent" },
    "theme": "live"
  },
  "messages": {
    "pets": {
      "pikachu": {
        "mood": { "idle": ["pika idle"] },
        "workingVoices": ["pika voice"],
        "time": { "morning": ["pika morning"] },
        "intent": { "test": { "run": "pika running", "ok": ["pika ok"], "fail": ["pika fail"] } }
      }
    }
  },
  "dialog": { "placement": "belowEditor", "position": "right" },
  "zoom": 1.0,
  "customBars": [
    { "id": "cost", "label": "cost", "source": "costH5", "cap": 10, "cells": 6 },
    { "id": "1h", "label": "1h", "source": "h5", "window": 60, "cap": 2000000, "cells": 6 }
  ]
}
```

The `demo.png` at the repo root is
captured from exactly this shape
(themed `accent` bars, the `cost` and
`1h` custom bars, `position: "right"`).

| Key | Default | Notes |
| --- | --- | --- |
| `feed.amount` | `30` | Clamped 0–100. Bare `/pet feed` and the Electron feed button use it; `/pet feed <n>` feeds `n` and persists it. Non-numeric: error, no write. `/pet feed [food]` picks the fanfare food (berry, oran, sitrus, pecha, lum, snack, cookie, cake, cupcake, donut, candy, chocolate). |
| `bars.glyphs.filled` / `.empty` | `"▓"` / `"░"` | Max 4 chars; control/C1/bidi chars stripped. |
| `bars.cells.energy` / `.h5` / `.week` | `4` / `6` / `6` | Integers 1–32. Custom-bar `cells` fall back by source: `energy`→`energy`, `week`/`costWeek`→`week`, else `h5`. |
| `bars.thresholds` | `[{ "pct": 70 }, { "pct": 90 }]` | `pct` 0–100, max 20. Fallback colours when a colour is unresolvable: below lowest `84`, lowest band `214`, middle bands `226`, highest `203` (single threshold → `214`). |
| `bars.colors` | `{ energy/h5/week: "accent" }` | Keyed by bar `id`, then by custom-bar `source`. Value: theme-var name, hex, `okhsl(...)`, `"256:214"`/`"214"`, or a 256 number (0–255). A config colour beats the theme; truecolor when `COLORTERM`/`TERM` advertises it (else 256), `NO_COLOR` disables colour. |
| `bars.theme` | `"live"` | `"live"` = current pi theme (`getTheme`/`ui.theme`, cached by name+mtime); any other string is a theme name. |
| `bars.enabled` | `"auto"` | `true`/`false`/`"auto"`. `"auto"` shows a 5h/weekly window only when polled (or last-good) data exists for it; `true` forces both windows (polled → last-good → local heuristic); `false` hides both. Energy always shows. Polling defaults are code constants, not config keys — see Polling below. |
| `messages.pets.<slug>` | `{}` (generic) | Slug = `asciiPetKey` (ASCII) or `imagePetSlug` (Petdex). Max 20 packs. |
| `messages.pets.<slug>.mood` | generic `MESSAGES` | Keys: `hatch`, `idle`, `talking`, `thinking`, `working`, `happy`, `panic`, `sleep`, `guard`, `running`. Empty arrays fall through per mood. |
| `messages.pets.<slug>.workingVoices` | generic voices | Working lines fall back to generic `WORKING_BASE` + the generic voice for the pet (`pikachu` fallback). |
| `messages.pets.<slug>.time` | generic `TIME_LINES` | Buckets: `morning`, `afternoon`, `evening`, `latenight`, `weekend`. |
| `messages.pets.<slug>.intent.<intent>` | generic `INTENT_*` | Intents: `test`, `commit`, `push`, `pull`, `merge`, `rebase`, `stash`, `checkout`, `build`, `lint`, `install`, `server`, `docker`, `network`, `search`, `pr`, `prmerge`, `review`, `dangerous`. `run` accepts a string or array; `ok`/`fail` are arrays. |
| `dialog.placement` | `"belowEditor"` | Only `setWidget` values: `aboveEditor` or `belowEditor`. |
| `dialog.position` | `"below"` | `above` / `below` stack the status lines over/under the pet; `left` / `right` place them beside the pet in one widget (kitty native images zip rows; iTerm2 falls back to `below`). `/pet dialog <pos>` sets both axes from one preset. |
| `zoom` | `1.0` | Clamped 0.5–2.0, step 0.1. Effective size = preset (`small` 1×, `large` 2×) × zoom; large art iff preset × zoom ≥ 2. Electron window ignores it. `/pet zoom <n>` persists it. |
| `customBars` | `[]` | Max 20. See below. |
| `customBars[].id` / `.label` / `.source` | required | `source`: `energy`, `h5`, `week`, `costH5`, `costWeek` (unknown skips with a warning). `id` `energy`/`h5`/`week` replaces that built-in; others append in array order. First occurrence of an `id` wins. |
| `customBars[].window` | 5h (300 min) / week (10080 min) | Minutes, max 43200 (30 days); ignored for `energy`. Overrides the window from local session logs. |
| `customBars[].cap` | `/pet limit` caps (5h `10_000_000`, week `50_000_000`); `energy` `100`; cost `0` | Positive, max `1e12`. Cost bars show `$`; no cap → `pct` 0. |
| `customBars[].cells` / `.glyphs` / `.thresholds` | as `bars.*` | Per-bar overrides, same bounds as `bars.*`. |
| `customBars[].visible` | `true` | `false` hides the bar. |

Bounds: messages ≤ 200 chars, ≤ 20
per bucket; ids/labels ≤ 64 chars;
`__proto__`/`constructor` keys are
dropped. Meter rows hold three bars;
overflow wraps to a second row, never
drops.

### Polling

The 5h/weekly bars poll real provider
limits (no new config keys; defaults
are code constants in
`extensions/limits.ts`):

- Endpoints: Anthropic
  `GET https://api.anthropic.com/api/oauth/usage`
  and Codex
  `GET https://chatgpt.com/backend-api/wham/usage`,
  returning used % for the 5h and
  weekly windows.
- Auth: pi OAuth via
  `ModelRegistry.getApiKeyAndHeaders`
  (no keys read from disk by the pet).
- Polls on `session_start`, every
  5 minutes, and immediately on
  `model_select`; stops on
  `session_shutdown`. Fetch timeout
  5s; `render()` never fetches.
- Fallback: polled → last-good (any
  age, in-memory only, reset on
  `session_start`) → local heuristic
  vs `/pet limit` caps, the last
  only when `bars.enabled: true`.
  In `auto`, a window with no data
  hides. No `notify` on poll
  success or failure.

| pi mood | Petdex row | Description |
| --- | --- | --- |
| idle, sleep | Row 0 (idle) | Pet stands still or snoozes. |
| working | Row 1 & 2 (runRight/runLeft) | Pet walks or runs right/left while reading/writing files. |
| talking | Row 3 (wave) | Pet waves when pi is explaining or planning. |
| happy, hatch | Row 4 (jump) | Pet jumps up and down on task success or click. |
| panic | Row 5 (failed) | Pet looks flat and sad on build/test failure or low energy click. |
| guard | Row 6 (waiting) | Pet sits down when keep-awake is active, guarding the system. |
| running | Row 7 (running) | Pet does skateboarding tricks/dances when executing commands. |
| thinking, review tools | Row 8 (review) | Pet wears a detective hat/visor and magnifying glass when reasoning. |

## Troubleshooting (Electron Companion)

The image companion self-heals: on first `/pet style image` it verifies the
Electron runtime and, if missing, downloads it once in the background. While it
sets up (or if it can't run), the terminal always shows a live **ASCII pet** so
you're never left with a blank or errored widget.

Check the runtime state anytime:

```text
/pet status      # look for the `Electron Runtime:` line (ready | installing | failed | unsupported)
```

### The window doesn't appear (Linux / Ubuntu)

Electron needs system GUI libraries and a display server. If `/pet status` shows
`Electron Runtime: failed` or the window spawns but never shows:

```bash
pi update                      # get the latest neo-pokepet-pi
# in pi:  /pet style image

# if the window still doesn't appear, install the GUI libraries Electron needs:
sudo apt-get install -y libnss3 libatk1.0-0 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2

# then retry the runtime in pi:
#   /pet setup
```

### Headless / SSH / WSL (no display)

If there's no `DISPLAY` / `WAYLAND_DISPLAY`, the Electron window can't open and
`/pet status` shows `Electron Runtime: unsupported`. This is expected — the pet
automatically runs in ASCII mode instead. Check your session has a display:

```bash
echo $DISPLAY            # empty on a headless/SSH session
```

### `Electron binary not found` / setup keeps failing

The one-time download comes from GitHub releases; a proxy or offline machine can
block it. Retry, or install the runtime manually into the package:

```bash
# retry in pi:
#   /pet setup

# or install Electron manually (scripts must be enabled so the binary downloads):
cd ~/.pi/agent/npm/node_modules/@eldermael/neo-pokepet-pi
npm install electron@^42.3.3 --no-save --foreground-scripts

# verify the binary resolves (should print a path, not an error):
node -e "console.log(require('electron'))"
```

If `npm config get ignore-scripts` prints `true`, that's why the binary never
downloads — the commands above force scripts on with `--foreground-scripts`.

### Installing a pet from the terminal does nothing

Use the **package name** with `npx` — only the scoped name resolves standalone:

```bash
npx @eldermael/neo-pokepet-pi add <slug>  # ✅ works
# npx neo-pets add <slug>                 # ❌ no such published package
# npx neo-pet  add <slug>                 # ❌ resolves to an unrelated package
```

## Buddy Personalities & Rarity Tiers

Every companion now has a unique, deterministic personality determined by its **slug** and **nickname**. Changing the pet's nickname recalculates its personality:
- **Stats**: Individual values for **Chaos**, **Curiosity**, and **Snark** (ranging from 10 to 100).
- **Rarity Tiers**: **Common**, **Rare**, or **Legendary**, which influence the ranges of your pet's stats.
- **Themed click responses**: Clicking on the pet triggers a dialogue response matching its dominant personality stat.
- Check these stats anytime with `/pet stats`!

## Smart Task Notifications

Never miss a long-running build or test completion:
- **Build Complete / Tests Passed**: Shows an emerald green glowing speech bubble and sets the pet to a happy jumping state.
- **Build Failed / Tests Failed**: Shows a crimson red glowing speech bubble and sets the pet to a flat/sad state.
- The notification bubble stays visible for **7 seconds** to ensure you see it.

## Low Energy Reactions

Keep your companion fed! 
- If energy drops below **20**, clicking the pet canvas triggers Row 5 (`failed` sad flat state) and frantic jumping, accompanied by a complaining quote (e.g. *"Ouch! Tummy rumbles... need a berry! 🍇"*).

## Community Pet Installation (`codex-pets.net`)

If a pet is not found in the standard Petdex manifest when running `/pet install <slug>`, the installer automatically falls back to:
```bash
npx -y codex-pets add <slug>
```
This downloads and extracts the pet into `~/.codex/pets/<slug>/` where Pokepet loads and selects it.


## ASCII Roster

The original ASCII pets remain available with `/pet style ascii`:

- Pikachu
- Charmander
- Squirtle
- Bulbasaur
- Eevee
- Jigglypuff
- Psyduck

ASCII pets are rendered directly in the terminal widget in a compact, neat layout.

> The ASCII roster is an unofficial fan project. Pokemon and Pokemon character
> names are trademarks of Nintendo, Creatures Inc., and GAME FREAK Inc. This
> project is not affiliated with, sponsored by, or endorsed by them. The ASCII
> art is original, stylized fan work.

## What It Reacts To

- model thinking, talking, and tool-call composition
- tests, builds, linting, installs, dev servers, Docker, network checks
- git commits, pushes, pulls, merges, rebases, stashes, checkouts
- PR creation, PR merges, review and diff tools
- file edits with filename-aware messages
- MCP tools and subagent dispatch
- model swaps, thinking-level changes, forks, and compaction
- flow state, repeated failures, and recovery

Energy persists across sessions in `~/.pi/agent/pokepet-state.json`. Event stats
persist in `~/.pi/agent/pokepet-events.jsonl`.

Native Petdex PNG frames are cached under:

```text
~/.pi/agent/pokepet-cache/petdex-native/
```

ANSI fallback frames are cached under:

```text
~/.pi/agent/pokepet-cache/petdex/
```

## Development

```bash
npm install
npm run lint
npm test
```

Project structure:

```text
extensions/
|-- index.ts                  wiring only: pi.on()/registerCommand dispatch
|-- commands.ts               /pet switch and help table
|-- pet-controller.ts         mood, energy, tick, choose, feed
|-- render.ts                 terminal widget rendering
|-- runtime.ts                shared wiring state (ctx, timers, caches)
|-- terminal-sprite.ts        in-terminal Petdex sprite preparation
|-- petdex-atlas.ts           shared atlas constants, validation, hashing
|-- petdex.ts                 local Petdex loading and gallery installs
|-- petdex-renderer.ts        sprite atlas to ANSI fallback frames
|-- petdex-native-renderer.ts sprite atlas to native PNG frames
|-- petdex-widget.ts          Pi TUI Image widget for native rendering
|-- electron-manager.ts       loopback server, SSE, Electron lifecycle
|-- electron-installer.ts     Electron binary download
|-- electron/                 main.cjs, preload.cjs, index.html, renderer.js
|-- awake.ts                  keep-awake (caffeinate / systemd-inhibit)
|-- usage.ts                  rolling usage windows from session logs
|-- mons.ts                   legacy ASCII roster and compact frame builder
|-- sprites.ts                legacy large ASCII art
|-- content.ts                mood lines and intent detection
|-- state.ts                  persistence and migration
`-- colors.ts                 ANSI color helpers
scripts/                     cli.js (add/list/remove/--help/--version)
tests/                       node:test suites (npm test)
.github/workflows/           lint + publish CI (test, lint, typecheck)
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `PI_POKEPET_PETDEX_DIR` | Petdex pets root (default `~/.codex/pets`). |
| `PI_POKEPET_PETDEX_MANIFEST_URL` | Petdex manifest URL (CLI only). |
| `PI_POKEPET_SESSIONS_DIR` | Session logs for usage (default `~/.pi/agent/sessions`). |
| `PI_POKEPET_REDUCED_MOTION` | `1`/`true` slows the tick and Electron frames. |
| `PI_POKEPET_WINDOW_WIDTH` / `PI_POKEPET_WINDOW_HEIGHT` | Electron window size. |
| `PI_POKEPET_WINDOW_DISPLAY` | Display index for the Electron window. |
| `PI_POKEPET_WINDOW_POSITION` | `bottom-right` (default), `bottom-left`, `top-right`, `top-left`. |
| `NO_COLOR` | Disables ANSI colour. |

## Provenance

This project was originally forked from
[pi-pokepet](https://github.com/djdiptayan1/pi-pokepet) by djdiptayan (MIT
licensed) and is published here as an independent repository. It carries the
in-terminal Petdex sprite mode + rolling usage bars from upstream PR #15 by
aryantuntune, which was not merged into the original project.

## License

MIT - see [LICENSE](./LICENSE).
