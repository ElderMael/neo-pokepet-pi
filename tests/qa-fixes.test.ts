import "./helpers/home.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-qa-pets-"));
const sessionsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-qa-sessions-"));
process.env.PI_POKEPET_PETDEX_DIR = petsDir;
process.env.PI_POKEPET_SESSIONS_DIR = sessionsDir;
test.after(() => {
	rmSync(petsDir, { recursive: true, force: true });
	rmSync(sessionsDir, { recursive: true, force: true });
});

test("should invalidate pet cache on same-mtime rewrite and spritesheet deletion", async () => {
	// given a pet loaded once
	const { loadLocalPetdexPet } = await import("../extensions/petdex.ts");
	const dir = join(petsDir, "qa-pet");
	mkdirSync(dir, { recursive: true });
	const write = (name: string) =>
		writeFileSync(
			join(dir, "pet.json"),
			JSON.stringify({ id: "qa-pet", displayName: name, description: "x", spritesheetPath: "spritesheet.png" }),
		);
	writeFileSync(join(dir, "spritesheet.png"), Buffer.from("sprite"));
	const fixed = new Date("2020-01-01T00:00:00.000Z");
	write("One");
	utimesSync(join(dir, "pet.json"), fixed, fixed);
	// when loading, rewriting with the same mtime, and loading again
	assert.equal(loadLocalPetdexPet("qa-pet")?.metadata.displayName, "One");
	write("Two!"); // same mtime, different size (#35: {mtimeMs, size} fingerprint)
	utimesSync(join(dir, "pet.json"), fixed, fixed);
	// then the second load sees the new content
	assert.equal(loadLocalPetdexPet("qa-pet")?.metadata.displayName, "Two!");
	// and a deleted spritesheet is not returned as valid
	rmSync(join(dir, "spritesheet.png"));
	assert.equal(loadLocalPetdexPet("qa-pet"), undefined);
});

test("should refresh usage after invalidateUsageCache and parse files over 5 MiB", async () => {
	// given a session file, then a same-mtime/same-size rewrite
	const { getUsageWindows, invalidateUsageCache } = await import("../extensions/usage.ts");
	const file = join(sessionsDir, "a.jsonl");
	const line = (tokens: number) =>
		`${JSON.stringify({ timestamp: new Date().toISOString(), message: { usage: { totalTokens: tokens, cost: { total: 0 } } } })}\n`;
	writeFileSync(file, line(5));
	invalidateUsageCache();
	assert.equal(getUsageWindows(true).h5.tokens, 5);
	const fixed = new Date("2020-01-01T00:00:00.000Z");
	utimesSync(file, fixed, fixed);
	writeFileSync(file, line(9));
	utimesSync(file, fixed, fixed);
	invalidateUsageCache();
	// then invalidation re-parses (9, not stale 5)
	assert.equal(getUsageWindows(true).h5.tokens, 9);
	// given a >5 MiB file
	const big = join(sessionsDir, "big.jsonl");
	writeFileSync(big, `${"x\n".repeat(3_000_000)}${line(7)}`);
	invalidateUsageCache();
	// then its tokens still count
	assert.equal(getUsageWindows(true).h5.tokens, 16);
});

test("should not collide hashAtlas parts and fall back for unknown large art", async () => {
	// given atlas hashing and large art
	const { hashAtlas } = await import("../extensions/petdex-atlas.ts");
	const { buildLargeFrame } = await import("../extensions/sprites.ts");
	const buf = Buffer.from("x");
	// when hashing ambiguous concatenations
	// then they differ, and unknown keys throw (documented contract)
	assert.notEqual(hashAtlas(buf, "small", 72, 5), hashAtlas(buf, "small", 7, 25));
	assert.ok(buildLargeFrame("missingno", "idle", 0).length > 3); // Pikachu fallback (arch A10)
});

test("should gate companion scan, scale reduced motion and resize the pet", () => {
	// given the sources
	const mgr = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	const renderer = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	const awake = readFileSync(join(repoRoot, "extensions/awake.ts"), "utf8");
	const petdex = readFileSync(join(repoRoot, "extensions/petdex.ts"), "utf8");
	// when checking the fixes
	// then a non-forced scan exists, reduced-motion multiplies after the mood
	// branch, --pet-size recomputes on resize, and guards are not duplicated
	assert.match(mgr, /const existing = findCompanionPids\(\);/);
	assert.match(renderer, /if \(isReducedMotion\) frameDuration \*= 2;/);
	assert.match(renderer, /addEventListener\("resize", updatePetSize\)/);
	assert.equal((awake.match(/if \(!spec\)/g) ?? []).length, 1);
	assert.equal((petdex.match(/\.filter\(\(entry\) => entry\.isDirectory\(\)\)/g) ?? []).length, 1);
});
