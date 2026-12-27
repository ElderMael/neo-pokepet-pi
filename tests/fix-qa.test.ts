import "./helpers/home.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should re-filter parseFile cache hits by the moved cutoff", async () => {
	// given a file with a 6-day-old entry at t0
	const { invalidateUsageCache, parseFile } = await import("../extensions/usage.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-qa-cutoff-"));
	const path = join(dir, "s.jsonl");
	const t0 = Date.now();
	const entry = JSON.stringify({
		timestamp: new Date(t0 - 6 * 86_400_000).toISOString(),
		message: { usage: { totalTokens: 7, cost: { total: 0 } } },
	});
	writeFileSync(path, `${entry}\n`);
	invalidateUsageCache();
	// when parsing at t0, then at t0+2d without invalidating
	assert.equal(parseFile(path, t0).length, 1);
	// then the 8-day-old entry is dropped on the cache hit
	assert.equal(parseFile(path, t0 + 2 * 86_400_000).length, 0);
	rmSync(dir, { recursive: true, force: true });
});

test("should reset eventDirReady on append failure and retry mkdir", async () => {
	// given logEvent source
	const src = read("extensions/state.ts");
	const fn = src.slice(src.indexOf("export function logEvent"));
	// when logging
	// then append failure clears the flag, and the outer catch does too
	assert.match(fn, /appendFileSync\(EVENT_FILE[\s\S]*?eventDirReady = false;/);
});

test("should check the decoded memo before the petKey early return", () => {
	// given prepareTerminalSprite source
	const src = read("extensions/terminal-sprite.ts");
	const fn = src.slice(src.indexOf("export async function prepareTerminalSprite"));
	// when preparing
	// then the decoded check precedes the petKey ready check
	assert.ok(fn.indexOf("terminalSprite.decodedNativePet &&") < fn.indexOf("const ready = terminalSprite.nativePet"));
});

test("should memoise a fresh manifest cache by stat fingerprint", async () => {
	// given a fresh manifest cache, then a same-mtime/same-size rewrite
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-qa-manifest-"));
	process.env.PI_POKEPET_PETDEX_DIR = dir;
	const { fetchPetdexManifest } = await import("../extensions/petdex.ts");
	const cacheFile = join(dir, "pokepet-manifest.json");
	const pet = (slug: string) => ({
		pets: [{ slug, displayName: "P", spritesheetUrl: "https://x.test/s.png", petJsonUrl: "https://x.test/p.json" }],
	});
	const fixed = new Date();
	writeFileSync(cacheFile, JSON.stringify(pet("first-pet")));
	utimesSync(cacheFile, fixed, fixed);
	// when fetching, rewriting same-size, and fetching again
	assert.deepEqual(
		(await fetchPetdexManifest()).pets.map((p) => p.slug),
		["first-pet"],
	);
	writeFileSync(cacheFile, JSON.stringify(pet("secon-pet")));
	utimesSync(cacheFile, fixed, fixed);
	// then the memo returns the first parse without re-reading
	assert.deepEqual(
		(await fetchPetdexManifest()).pets.map((p) => p.slug),
		["first-pet"],
	);
	rmSync(dir, { recursive: true, force: true });
});

test("should iterate getSystemProcesses lazily and stamp prune after the walk", () => {
	// given sources
	const ctrl = read("extensions/pet-controller.ts");
	const fn = ctrl.slice(ctrl.indexOf("export function getSystemProcesses"));
	const renderer = read("extensions/petdex-renderer.ts");
	const prune = renderer.slice(renderer.indexOf("export function pruneCacheDir"), renderer.indexOf("const RESET"));
	// when scanning processes and pruning
	// then lines are taken via indexOf, and the prune stamp follows the walk
	assert.match(fn, /output\.indexOf\("\\n", offset\)/);
	assert.doesNotMatch(fn, /output\.split\("\\n"\)/);
	assert.ok(prune.indexOf("walk(dir)") < prune.indexOf("lastPruneAt.set(dir, now)"));
});
