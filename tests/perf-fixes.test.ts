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

test("should fingerprint broadcastState from slug/mood/message/energy/nick/lastIntent, dropping frameIdx", () => {
	// given the manager and Electron renderer
	const manager = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	const renderer = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	const broadcast = manager.slice(
		manager.indexOf("export function broadcastState"),
		manager.indexOf("let lastSpawnAt"),
	);
	const serialized = manager.slice(
		manager.indexOf("function getSerializedState"),
		manager.indexOf("let lastBroadcastFingerprint"),
	);
	// when broadcasting
	// then the fingerprint is taken before serialising and frameIdx is off the wire
	assert.match(
		broadcast,
		/const fingerprint = JSON\.stringify\(\{[\s\S]*?slug: state\.imagePetSlug,[\s\S]*?mood: state\.mood,[\s\S]*?message: state\.message,[\s\S]*?energy: state\.energy,[\s\S]*?nick: state\.nick,[\s\S]*?lastIntent: state\.lastIntent/,
	);
	assert.match(broadcast, /if \(fingerprint === lastBroadcastFingerprint\) return;/);
	assert.doesNotMatch(serialized, /frameIdx/);
	assert.doesNotMatch(renderer, /data\.frameIdx/);
	// and the renderer drops the ?t= cache-buster
	assert.doesNotMatch(renderer, /spritesheet\?t=/);
});

test("should stream /spritesheet with ETag/Last-Modified and immutable Cache-Control", () => {
	// given the /spritesheet handler
	const manager = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	const handler = manager.slice(
		manager.indexOf('if (url.pathname === "/spritesheet")'),
		manager.indexOf('if (url.pathname === "/action/feed")'),
	);
	// when serving the spritesheet
	// then it streams with validators and 304s, never re-reading the whole file
	assert.match(handler, /createReadStream\(pet\.spritesheetPath\)\.pipe\(res\)/);
	assert.match(handler, /ETag: etag/);
	assert.match(handler, /"Last-Modified": lastModified/);
	assert.match(handler, /"Cache-Control": "public, max-age=31536000, immutable"/);
	assert.match(handler, /res\.writeHead\(304/);
	assert.doesNotMatch(handler, /readFileSync\(pet\.spritesheetPath\)/);
});

test("should single-verify killVerifiedCompanion and reapStaleCompanion", () => {
	// given the manager source
	const src = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	const kill = src.slice(
		src.indexOf("export function killVerifiedCompanion"),
		src.indexOf("function reapStaleCompanion"),
	);
	const reap = src.slice(src.indexOf("function reapStaleCompanion"), src.indexOf("let lastCompanionScan"));
	// when verifying a companion PID
	// then killVerifiedCompanion reads argv once, and reap delegates to it
	assert.equal((kill.match(/isPokepetCompanion\(/g) ?? []).length, 1);
	assert.equal((reap.match(/killVerifiedCompanion\(/g) ?? []).length, 1);
	assert.equal((reap.match(/isPokepetCompanion\(/g) ?? []).length, 0);
});

test("should trust PID file + isProcessAlive before scanning /proc in findCompanionPids", () => {
	// given the manager source
	const src = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function findCompanionPids"), src.indexOf("let server: Server"));
	// when finding companions
	// then a live, on-port PID-file entry returns before any /proc scan
	assert.ok(fn.indexOf("readPidFile()") < fn.indexOf("isProcessAlive(pid)"));
	assert.ok(fn.indexOf("isProcessAlive(pid)") < fn.indexOf('readdirSync("/proc")'));
	assert.match(fn, /isProcessAlive\(pid\) && isCompanionOnPort\(pid\)/);
	assert.match(fn, /lastCompanionPids = \[pid\];/);
	// and the scan is only the fallback for a stale/missing/wrong-port PID
	assert.match(src, /function isCompanionOnPort[\s\S]*?--port=\$\{serverPort\}[\s\S]*?--type=/);
});

test("should hoist reducedMotion to load/resize and guard style.transform on rounded posX", () => {
	// given the renderer source
	const src = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	const animate = src.slice(src.indexOf("function animate(timestamp)"), src.indexOf("// Start animation loop"));
	// when sampling reduced-motion
	// then it is read once at load and refreshed on resize, never per frame
	assert.match(src, /let isReducedMotion = reducedMotion\(\);/);
	assert.match(src, /window\.addEventListener\("resize", refreshReducedMotion\)/);
	assert.match(animate, /if \(isReducedMotion\) frameDuration \*= 2;/);
	assert.doesNotMatch(animate, /reducedMotion\(\)/);
	// and style.transform is only written when the rounded position changes
	assert.match(animate, /const roundedPosX = Math\.round\(posX\);/);
	assert.match(
		animate,
		/if \(roundedPosX !== lastAppliedPosX \|\| roundedTranslateY !== lastAppliedTranslateY\) \{[\s\S]*?petContainer\.style\.transform = transformStr;/,
	);
});

test("should drop the transform transition on the rAF-driven #pet-container", () => {
	// given the Electron window markup
	const html = readFileSync(join(repoRoot, "extensions/electron/index.html"), "utf8");
	const container = html.slice(html.indexOf("#pet-container {"), html.indexOf("#pet-container:active"));
	// when rendering per frame
	// then the rAF-driven element has no transform transition, keeping
	// the unrelated opacity transitions intact
	assert.doesNotMatch(container, /transition\s*:\s*transform/);
	assert.match(html, /#speech-bubble[\s\S]*?transition: opacity/);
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
