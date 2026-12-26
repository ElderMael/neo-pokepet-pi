import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-perf-pets-"));
process.env.PI_POKEPET_PETDEX_DIR = petsDir;
test.after(() => {
	rmSync(petsDir, { recursive: true, force: true });
});

test("should serve pet cache hits by stat only and miss on stat change", async () => {
	// given a pet loaded once, with a fixed mtime
	const { loadLocalPetdexPet } = await import("../extensions/petdex.ts");
	const dir = join(petsDir, "perf-pet");
	mkdirSync(dir, { recursive: true });
	const write = (name: string) =>
		writeFileSync(
			join(dir, "pet.json"),
			JSON.stringify({ id: "perf-pet", displayName: name, description: "x", spritesheetPath: "spritesheet.png" }),
		);
	const fixed = new Date("2020-01-01T00:00:00.000Z");
	writeFileSync(join(dir, "spritesheet.png"), Buffer.from("sprite"));
	write("One");
	utimesSync(join(dir, "pet.json"), fixed, fixed);
	utimesSync(join(dir, "spritesheet.png"), fixed, fixed);
	// when loading, rewriting same-mtime/same-size, and loading again
	assert.equal(loadLocalPetdexPet("perf-pet")?.metadata.displayName, "One");
	write("Two"); // same size, same mtime: stat-only hit, no re-read
	utimesSync(join(dir, "pet.json"), fixed, fixed);
	// then the hit returns the cached pet without re-reading pet.json
	assert.equal(loadLocalPetdexPet("perf-pet")?.metadata.displayName, "One");
	// when bumping the mtime, then loading again
	utimesSync(join(dir, "pet.json"), new Date("2021-01-01T00:00:00.000Z"), new Date("2021-01-01T00:00:00.000Z"));
	// then the stat miss reloads and sees the new content
	assert.equal(loadLocalPetdexPet("perf-pet")?.metadata.displayName, "Two");
});

test("should decode the spritesheet once to raw RGBA, slicing every frame from it", () => {
	// given the renderPetdexPetForColumns source
	const src = readFileSync(join(repoRoot, "extensions/petdex-renderer.ts"), "utf8");
	const fn = src.slice(src.indexOf("export async function renderPetdexPetForColumns"));
	// when counting decodes of the sheet buffer in it
	// then it decodes once, never probes metadata or re-extracts the sheet
	assert.equal((fn.match(/sharp\(buffer\)/g) ?? []).length, 1);
	assert.equal((fn.match(/\.metadata\(\)/g) ?? []).length, 0);
	assert.equal((fn.match(/sharp\(buffer\)\.extract/g) ?? []).length, 0);
});

test("should validate the native cache root once and join frames by basename", () => {
	// given readCachedNativePet source
	const src = readFileSync(join(repoRoot, "extensions/petdex-native-renderer.ts"), "utf8");
	const fn = src.slice(
		src.indexOf("export function readCachedNativePet"),
		src.indexOf("export function writeCachedNativePet"),
	);
	// when counting containment walks in it
	// then it resolves the root once and joins each frame by basename
	assert.equal((fn.match(/resolveContainedPath\(/g) ?? []).length, 1);
	assert.equal((fn.match(/join\(root, frame\.filename\)/g) ?? []).length, 1);
});

test("should memoise the decoded native pet in terminalSprite on slug/size/cols", () => {
	// given prepareTerminalSprite source
	const src = readFileSync(join(repoRoot, "extensions/terminal-sprite.ts"), "utf8");
	const fn = src.slice(src.indexOf("export async function prepareTerminalSprite"));
	// when preparing a native pet
	// then it reuses decodedNativePet on a slug/size/cols hit
	assert.match(fn, /decodedNativePet/);
	assert.match(fn, /decodedKey\?\.slug === pet\.slug/);
	assert.match(fn, /decodedKey\.size === size/);
	assert.match(fn, /decodedKey\.cols === cols/);
});

test("should resolve the pet dir once and hash no file on a cache hit", () => {
	// given the loadLocalPetdexPet source
	const src = readFileSync(join(repoRoot, "extensions/petdex.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function loadLocalPetdexPet"), src.indexOf("\nexport function listLocal"));
	// when counting dir resolutions and hashes in it
	// then it resolves the dir once and never hashes
	assert.equal((fn.match(/resolvePetdexPetDir\(/g) ?? []).length, 1);
	assert.equal((fn.match(/createHash|petCacheKey/g) ?? []).length, 0);
});
