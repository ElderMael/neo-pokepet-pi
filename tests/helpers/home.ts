/**
 * Shared test isolation for `HOME`.
 *
 * Several extension modules capture `homedir()`-derived paths at
 * import time (`extensions/state.ts` DIR, `petdex.ts`
 * PETDEX_PETS_DIR, `petdex-renderer.ts` / `petdex-native-renderer.ts`
 * CACHE_DIR, `electron-manager.ts` PID_FILE, `usage.ts`
 * SESSIONS_DIR). `node --test` runs each test file in its own
 * child process in parallel, so a file that imports an extension
 * before `process.env.HOME` is set — or never sets it — captures
 * the real `~/.pi/agent` and races other files writing
 * `pokepet-state.json` / `pokepet-events.jsonl` / caches there.
 *
 * Import this module (side effect) as the first import of a test
 * file, or call `isolateHome` before any dynamic `import` of an
 * extension, so every capture sees a per-file `mkdtemp` HOME.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

export function isolateHome(prefix = "neo-pokepet-pi-home-"): string {
	const homeDir = mkdtempSync(join(tmpdir(), prefix));
	process.env.HOME = homeDir;
	test.after(() => rmSync(homeDir, { recursive: true, force: true }));
	return homeDir;
}

/** Per-file isolated HOME, set at import time (before extension imports). */
export const isolatedHomeDir = isolateHome();
