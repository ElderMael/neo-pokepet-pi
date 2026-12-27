import "./helpers/home.ts";
import assert from "node:assert/strict";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-perf-pets-"));
process.env.PI_POKEPET_PETDEX_DIR = petsDir;
test.after(() => {
	rmSync(petsDir, { recursive: true, force: true });
});

test("should re-hash pet cache hits and miss on same-mtime/same-size rewrite", async () => {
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
	write("Two"); // same size, same mtime: content hash misses
	utimesSync(join(dir, "pet.json"), fixed, fixed);
	// then the hit re-hashes and sees the new content
	assert.equal(loadLocalPetdexPet("perf-pet")?.metadata.displayName, "Two");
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
	// then it resolves the root once and per frame, never by plain join
	assert.ok((fn.match(/resolveContainedPath\(/g) ?? []).length >= 2);
	assert.doesNotMatch(fn, /join\(root, frame\.filename\)/);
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
	assert.match(broadcast, /const payload = getSerializedState\(\);/);
	assert.match(
		broadcast,
		/displayName: payload\.displayName,[\s\S]*?description: payload\.description,[\s\S]*?personality: payload\.personality/,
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
	assert.match(
		handler,
		/createReadStream\(pet\.spritesheetPath\)[\s\S]*?\.on\("error", \(\) => res\.destroy\(\)\)[\s\S]*?\.pipe\(res\)/,
	);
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
	assert.match(fn, /if \(seeded !== null\) pids\.push\(seeded\);/);
	assert.doesNotMatch(fn, /lastCompanionPids = \[pid\];/);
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
	assert.match(src, /addEventListener\?\.\("change", refreshReducedMotion\)/);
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

test("should prune a cache dir at most once per 60s, however often a write calls it", async () => {
	// given a cache dir with a file older than the 7-day max age
	const { pruneCacheDir } = await import("../extensions/petdex-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-prune-"));
	const now = new Date("2026-01-08T00:00:00.000Z").getTime();
	const stale = new Date(now - 8 * 86_400_000);
	const makeStale = (name: string) => {
		const path = join(dir, name);
		writeFileSync(path, "x");
		utimesSync(path, stale, stale);
	};
	try {
		makeStale("stale-1");
		// when pruning at `now`
		pruneCacheDir(dir, 7 * 86_400_000, 200, now);
		// then the stale file is removed
		assert.equal(existsSync(join(dir, "stale-1")), false);
		// when a second stale file appears and pruning runs 1s later
		makeStale("stale-2");
		pruneCacheDir(dir, 7 * 86_400_000, 200, now + 1000);
		// then the 60s guard skips the walk and the file survives
		assert.equal(existsSync(join(dir, "stale-2")), true);
		// when pruning runs 60s after the first prune
		pruneCacheDir(dir, 7 * 86_400_000, 200, now + 60_000);
		// then the guard lifts and the stale file is removed
		assert.equal(existsSync(join(dir, "stale-2")), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("should unlink only the oldest fresh files when over the entry cap", async () => {
	// given fresh files with increasing mtimes and a cap of 2
	const { pruneCacheDir } = await import("../extensions/petdex-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-prune-cap-"));
	const now = new Date("2026-01-08T00:00:00.000Z").getTime();
	try {
		for (const [name, ageDays] of [
			["oldest", 3],
			["middle", 2],
			["newest", 1],
		] as const) {
			const path = join(dir, name);
			writeFileSync(path, "x");
			const mtime = new Date(now - ageDays * 86_400_000);
			utimesSync(path, mtime, mtime);
		}
		// when pruning with maxEntries 2
		pruneCacheDir(dir, 7 * 86_400_000, 2, now);
		// then only the oldest fresh file is unlinked, the rest stay
		assert.equal(existsSync(join(dir, "oldest")), false);
		assert.equal(existsSync(join(dir, "middle")), true);
		assert.equal(existsSync(join(dir, "newest")), true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("should sort only when fresh files exceed the entry cap", () => {
	// given pruneCacheDir source
	const src = readFileSync(join(repoRoot, "extensions/petdex-renderer.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function pruneCacheDir"), src.indexOf("const RESET"));
	// when pruning
	// then the sort (and excess unlink) is inside the over-cap guard
	assert.equal((fn.match(/fresh\.sort/g) ?? []).length, 1);
	assert.match(fn, /if \(fresh\.length > maxEntries\) \{[\s\S]*?fresh\.sort/);
});

test("should resolve the pet dir once and hash no file on a cache hit", () => {
	// given the loadLocalPetdexPet source
	const src = readFileSync(join(repoRoot, "extensions/petdex.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function loadLocalPetdexPet"), src.indexOf("\nexport function listLocal"));
	// when counting dir resolutions and hashes in it
	// then it resolves the dir once and re-hashes on a hit
	assert.equal((fn.match(/resolvePetdexPetDir\(/g) ?? []).length, 1);
	assert.ok((fn.match(/hashFile\(/g) ?? []).length >= 2);
});

test("should pre-check detectIntent with includes and first-token dispatch", async () => {
	// given: detectIntent source
	const { detectIntent } = await import("../extensions/content.ts");
	const src = readFileSync(join(repoRoot, "extensions/content.ts"), "utf8");
	const fn = src.slice(
		src.indexOf("function detectIntentLower"),
		src.indexOf("/** Detect a high-level intent from a bash"),
	);
	// when: detecting intents
	// then: every regex is behind an includes() pre-check, the head match reads
	// at most three tokens, and the wrapper lowers the command exactly once
	assert.match(fn, /hasAny\(x, \[.*\]\)/);
	assert.match(fn, /x\.includes\("gh"\)/);
	assert.match(fn, /const head = \/\^\\s\*\(\\S\+\)[^;]*\.exec\(x\);/);
	assert.equal(
		(src.slice(src.indexOf("export function detectIntent"), src.indexOf("/** Known MCP")).match(/toLowerCase/g) ?? [])
			.length,
		1,
	);
	// and first-token / non-first-token cases keep their original intents
	assert.equal(detectIntent("git commit"), "commit");
	assert.equal(detectIntent("GIT  COMMIT"), "commit");
	assert.equal(detectIntent("echo hi; git push origin main"), "push");
	assert.equal(detectIntent("npm run test"), "test");
	assert.equal(detectIntent("npm run build"), "build");
	assert.equal(detectIntent("npm i"), "install");
	assert.equal(detectIntent("gh pr merge 1"), "prmerge");
	assert.equal(detectIntent("gh pr create"), "pr");
	assert.equal(detectIntent("rm -rf /tmp/x"), "dangerous");
	assert.equal(detectIntent("docker ps"), "docker");
	assert.equal(detectIntent("curl https://example.test"), "network");
	assert.equal(detectIntent("grep foo bar"), "search");
	assert.equal(detectIntent("echo hello"), undefined);
});

test("should cache detectIntent results by command", async () => {
	// given: the detectIntent wrapper
	const { detectIntent } = await import("../extensions/content.ts");
	const src = readFileSync(join(repoRoot, "extensions/content.ts"), "utf8");
	const wrapper = src.slice(src.indexOf("export function detectIntent"), src.indexOf("/** Known MCP"));
	// when: detecting the same command twice
	assert.equal(detectIntent("git commit -m x"), "commit");
	// then: the second call hits the bounded intentCache
	assert.match(wrapper, /intentCache\.has\(key\)/);
	assert.match(wrapper, /intentCache\.set\(key, intent\)/);
	assert.match(wrapper, /INTENT_CACHE_MAX/);
});

test("should early-return on a cheap ASCII signature before building frame/status/meter", () => {
	// given: the ASCII path of render()
	const src = readFileSync(join(repoRoot, "extensions/render.ts"), "utf8");
	const ascii = src.slice(src.indexOf("\t// ASCII path"));
	// when: rendering the ASCII fallback
	// then: a cheap signature from mood, floor(frameIdx/3), message and
	// energy is compared before renderAsciiFrame/statusLines/statusMeterLine,
	// so the 2 of 3 ticks that change nothing build nothing
	assert.match(
		ascii,
		/state\.imagePetSlug,[\s\S]*?state\.cap5h,[\s\S]*?state\.capWeek,[\s\S]*?usage\.h5\.tokens,[\s\S]*?usage\.week\.tokens/,
	);
	assert.match(ascii, /if \(cheapSignature === lastCheapSignature\) return;/);
	assert.ok(ascii.indexOf("if (cheapSignature === lastCheapSignature) return;") < ascii.indexOf("renderAsciiFrame()"));
	assert.ok(ascii.indexOf("if (cheapSignature === lastCheapSignature) return;") < ascii.indexOf("statusLines("));
	assert.ok(
		ascii.indexOf("if (cheapSignature === lastCheapSignature) return;") < ascii.indexOf("statusMeterLines(undefined"),
	);
	// and non-ASCII renders clear the cheap cache so a fallback rebuilds
	assert.match(src, /runtime\.lastRendered = "hidden";[\s\S]*?lastCheapSignature = "";/);
});

test("should yield lines via a start offset without re-slicing the remainder", async () => {
	// given: readLinesChunked source and a >1 MiB file of many short lines
	// ending in an unterminated usage entry
	const src = readFileSync(join(repoRoot, "extensions/usage.ts"), "utf8");
	const fn = src.slice(src.indexOf("function* readLinesChunked"), src.indexOf("export function parseFile"));
	const { invalidateUsageCache, parseFile } = await import("../extensions/usage.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-readlines-"));
	const path = join(dir, "many.jsonl");
	const entry = JSON.stringify({
		timestamp: new Date().toISOString(),
		message: { usage: { totalTokens: 7, cost: { total: 0 } } },
	});
	writeFileSync(path, `${"x\n".repeat(600_000)}${entry}`);
	invalidateUsageCache();
	// when parsing the file
	let entries: ReturnType<typeof parseFile>;
	try {
		entries = parseFile(path, Date.now());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	// then: only the yielded line is sliced via a start offset, the
	// remainder is never re-sliced, and the unterminated last line parses
	assert.match(fn, /let start = 0;/);
	assert.match(fn, /yield buf\.slice\(start, nl\);/);
	assert.match(fn, /start = nl \+ 1;/);
	assert.equal((fn.match(/buf = buf\.slice/g) ?? []).length, 1);
	assert.match(fn, /StringDecoder/);
	assert.match(fn, /start >= buf\.length \/ 2/);
	assert.equal(entries.length, 1);
	assert.equal(entries[0]?.tokens, 7);
});

test("should return undefined for a long command with no intent marker", async () => {
	// given: a long command with no intent marker
	const { detectIntent } = await import("../extensions/content.ts");
	const cmd = `echo ${"a ".repeat(5000)}`;
	// when: detecting its intent
	// then: it is undefined, found by pre-checks without scanning markers
	assert.equal(detectIntent(cmd), undefined);
});

test("should serve a fresh manifest cache without fetching, refetch when stale", async () => {
	// given: a manifest cache file, fresh then stale, and a counting fetch
	const { fetchPetdexManifest, MANIFEST_CACHE_TTL_MS } = await import("../extensions/petdex.ts");
	const cacheFile = join(petsDir, "pokepet-manifest.json");
	const cached = {
		pets: [
			{
				slug: "cached-pet",
				displayName: "Cached",
				spritesheetUrl: "https://x.test/s.png",
				petJsonUrl: "https://x.test/p.json",
			},
			{
				slug: "../evil",
				displayName: "Evil",
				spritesheetUrl: "https://x.test/s.png",
				petJsonUrl: "https://x.test/p.json",
			},
		],
	};
	let fetches = 0;
	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async () => {
		fetches++;
		return new Response(
			JSON.stringify({
				pets: [
					{
						slug: "fresh-pet",
						displayName: "Fresh",
						spritesheetUrl: "https://x.test/s.png",
						petJsonUrl: "https://x.test/p.json",
					},
				],
			}),
			{ status: 200 },
		);
	}) as typeof fetch;
	try {
		// when: the cache is fresh
		writeFileSync(cacheFile, JSON.stringify(cached));
		// then: it is served normalized (invalid dropped) with no fetch
		assert.deepEqual(
			(await fetchPetdexManifest()).pets.map((pet) => pet.slug),
			["cached-pet"],
		);
		assert.equal(fetches, 0);
		// when: the cache is older than the TTL
		const stale = new Date(Date.now() - MANIFEST_CACHE_TTL_MS - 1);
		utimesSync(cacheFile, stale, stale);
		// then: it refetches and writes the fetched manifest back compactly
		assert.deepEqual(
			(await fetchPetdexManifest()).pets.map((pet) => pet.slug),
			["fresh-pet"],
		);
		assert.equal(fetches, 1);
		const written = readFileSync(cacheFile, "utf8");
		assert.equal(written, JSON.stringify(JSON.parse(written)));
		assert.equal(written.includes("\n  "), false);
	} finally {
		globalThis.fetch = originalFetch;
		rmSync(cacheFile, { force: true });
	}
});

test("should look up install entries with find and skip haystacks when unfiltered", () => {
	// given: installPetdexPet and gallery filter sources
	const src = readFileSync(join(repoRoot, "extensions/petdex.ts"), "utf8");
	const install = src.slice(src.indexOf("export async function installPetdexPet"), src.indexOf("/** Delete a pet dir"));
	const commands = readFileSync(join(repoRoot, "extensions/commands.ts"), "utf8");
	const gallery = commands.slice(commands.indexOf('cmd: "gallery"'), commands.indexOf('cmd: "install"'));
	// when: counting lookups and haystack builds
	// then: install uses find, and gallery builds haystacks only when query is set
	assert.match(install, /manifest\.pets\.find\(\(pet\) => pet\.slug === slug\)/);
	assert.doesNotMatch(install, /new Map\(manifest\.pets\.map\(/);
	assert.match(
		gallery,
		/const pets = query[\s\S]*?\.toLowerCase\(\)\.includes\(query\)[\s\S]*?: manifest\.pets\.slice\(0, 20\)/,
	);
});

test("should lower each process line once and match via execFileSync ps args", async () => {
	// given: getSystemProcesses source and a case-insensitive query
	const { getSystemProcesses } = await import("../extensions/pet-controller.ts");
	const src = readFileSync(join(repoRoot, "extensions/pet-controller.ts"), "utf8");
	const fn = src.slice(
		src.indexOf("export function getSystemProcesses"),
		src.indexOf("export function formatGalleryPet"),
	);
	// given: a stub `ps` on PATH returning canned lines (no real runner
	// process list, so the result is the same on every machine)
	const originalPath = process.env.PATH;
	const stubDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-ps-"));
	try {
		writeFileSync(
			join(stubDir, "ps"),
			"#!/bin/sh\nprintf '%s\\n' '  PID COMMAND' '  111 /usr/local/bin/node' " +
				"'  222 /opt/node/bin/node' '  333 /usr/sbin/cron' '  444 node' " +
				"'  555 /usr/bin/Node' '  666 /usr/local/bin/node' " +
				"'  777 /usr/local/bin/node' '  888 /usr/local/bin/node'\n",
		);
		chmodSync(join(stubDir, "ps"), 0o755);
		process.env.PATH = `${stubDir}${delimiter}${originalPath ?? ""}`;
		// when: querying with an uppercase needle and a small limit
		const matches = getSystemProcesses("NODE", 5);
		// then: only one lowercase per line (plus the query once), matched
		// against the whole line, and ps runs by args, never a shell pipeline
		assert.equal((fn.match(/\.toLowerCase\(\)/g) ?? []).length, 2);
		assert.match(fn, /trimmed\.toLowerCase\(\)\.includes\(normalizedQuery\)/);
		assert.doesNotMatch(fn, /name\.toLowerCase|fullPath\.toLowerCase|execSync\(|grep|head -n/);
		assert.match(fn, /execFileSync\("ps", \["-ax", "-o", "pid,comm"\]/);
		assert.deepEqual(matches, [
			{ pid: 111, name: "node" },
			{ pid: 222, name: "node" },
			{ pid: 444, name: "node" },
			{ pid: 555, name: "Node" },
			{ pid: 666, name: "node" },
		]);
	} finally {
		if (originalPath === undefined) delete process.env.PATH;
		else process.env.PATH = originalPath;
		rmSync(stubDir, { recursive: true, force: true });
	}
});

test("should evict the pet cache only once when at capacity (#49)", () => {
	// given: loadLocalPetdexPet source
	const src = readFileSync(join(repoRoot, "extensions/petdex.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function loadLocalPetdexPet"), src.indexOf("\nexport function listLocal"));
	// when: counting eviction guards
	// then: one eviction, not the duplicate
	assert.equal((fn.match(/petCache\.size >= 100/g) ?? []).length, 1);
});

test("should hoist ANSI regexes and read RGBA bytes without per-pixel objects (#49)", async () => {
	// given: renderRgbaToAnsiLines / trimTransparentMargins / stripAnsi sources
	const src = readFileSync(join(repoRoot, "extensions/petdex-renderer.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function renderRgbaToAnsiLines"), src.indexOf("function targetWidth"));
	const { stripAnsi, visibleWidth } = await import("../extensions/petdex-renderer.ts");
	// when: rendering and stripping
	// then: no new RegExp or pixel() call, and behaviour is unchanged
	assert.equal((fn.match(/new RegExp/g) ?? []).length, 0);
	assert.doesNotMatch(fn, /pixel\(/);
	assert.match(src, /const ANSI_PATTERN = new RegExp/);
	assert.equal(stripAnsi("\x1b[38;2;1;2;3mhi\x1b[0m"), "hi");
	assert.equal(visibleWidth("\x1b[38;2;1;2;3mhi\x1b[0m"), 2);
});

test("should re-assert always-on-top on blur and on a Linux interval", () => {
	// given: electron main.cjs
	const src = readFileSync(join(repoRoot, "extensions/electron/main.cjs"), "utf8");
	// when: inspecting the guard
	// then: the blur handler remains, and a Linux-only interval re-asserts
	assert.match(src, /mainWindow\.on\("blur", reassertAlwaysOnTop\)/);
	assert.match(src, /if \(isLinux\) \{[\s\S]*?onTopTimer = setInterval\(reassertAlwaysOnTop, 1000\)/);
	assert.match(src, /if \(onTopTimer\) clearInterval\(onTopTimer\)/);
});

test("should compute basename once and keep the motion watchdog polling (#49)", () => {
	// given: index.ts tool_call and session_start sources
	const src = readFileSync(join(repoRoot, "extensions/index.ts"), "utf8");
	const handler = src.slice(src.indexOf("if (/^(write|edit"), src.indexOf('if (tool === "bash")'));
	// when: handling an edit tool call
	// then: one basename, and the watchdog keeps polling after a change
	assert.equal((handler.match(/basename\(path\)/g) ?? []).length, 1);
	assert.doesNotMatch(src, /clearInterval\(runtime\.motionWatchdog!\)/);
});

test("should count stats types in a single pass over the last 24h (#49)", () => {
	// given: the stats handler source
	const src = readFileSync(join(repoRoot, "extensions/commands.ts"), "utf8");
	const handler = src.slice(src.indexOf('cmd: "stats"'), src.indexOf('cmd: "status"'));
	// when: counting
	// then: one loop, no per-type filter
	assert.match(handler, /for \(const event of evs\)/);
	assert.doesNotMatch(handler, /\.filter\(\(event\) => event\.type === type\)/);
	assert.equal((handler.match(/counts\[event\.type\] =/g) ?? []).length, 1);
});

test("should validate buildFrame eyes by length, discarding no splitEyes results (#49)", async () => {
	// given: buildFrame source and a frame
	const src = readFileSync(join(repoRoot, "extensions/mons.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function buildFrame"), src.indexOf("\nexport function"));
	const { buildFrame, MON } = await import("../extensions/mons.ts");
	// when: building a frame
	// then: no splitEyes call, and the frame still builds
	assert.doesNotMatch(fn, /splitEyes|void leftEye|void rightEye/);
	assert.equal(buildFrame(MON.pikachu!, "idle", 0).length, 3);
});

test("should splice large-frame eyes at cached slot indices (#49)", async () => {
	// given: buildLargeFrame source and a frame
	const src = readFileSync(join(repoRoot, "extensions/sprites.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function buildLargeFrame"));
	const { buildLargeFrame } = await import("../extensions/sprites.ts");
	// when: building a large frame
	// then: no per-line replace, and the L/R slots are filled
	assert.doesNotMatch(fn, /\.replace\("L"/);
	assert.doesNotMatch(fn, /\.replace\("R"/);
	assert.match(fn, /eyeSlots\(sprite\)/);
	const frame = buildLargeFrame("pikachu", "idle", 0).join("\n");
	assert.doesNotMatch(frame, /[LR]/);
});

test("should memoise workingPool and reuse now in tick (#49)", async () => {
	// given: workingPool / tick sources
	const content = readFileSync(join(repoRoot, "extensions/content.ts"), "utf8");
	const controller = readFileSync(join(repoRoot, "extensions/pet-controller.ts"), "utf8");
	const tick = controller.slice(
		controller.indexOf("export function tick"),
		controller.indexOf("export function noteEdit"),
	);
	const { workingMessage } = await import("../extensions/content.ts");
	// when: picking a working line and ticking
	// then: the pool is cached, tick reads Date.now once, and lines still pick
	assert.match(content, /workingPoolCache\.get\(key\)/);
	assert.match(content, /workingPoolCache\.set\(key, pool\)/);
	assert.equal((tick.match(/Date\.now\(\)/g) ?? []).length, 1);
	assert.match(tick, /const since = now - state\.lastActivity;/);
	assert.ok(workingMessage("pikachu", "working").length > 0);
});

test("should classify bubble outcomes with one regex scan (#49)", () => {
	// given: showBubble source
	const src = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	const fn = src.slice(src.indexOf("function showBubble"), src.indexOf("// Animation properties"));
	// when: classifying
	// then: one exec, no per-phrase includes
	assert.equal((fn.match(/\.includes\(/g) ?? []).length, 0);
	assert.ok(fn.includes("/(?:Build|Tests) failed/.test(text)"));
	assert.ok(
		fn.indexOf("/(?:Build|Tests) failed/.test(text)") <
			fn.indexOf("/(?:Build|Tests) (complete|passed|failed)/.exec(text)"),
	);
});

test("should fetch the base branch only when its ref is missing (#49)", () => {
	// given: getModifiedFiles source
	const src = readFileSync(join(repoRoot, "scripts/check-version-bump.js"), "utf8");
	const fn = src.slice(src.indexOf("function getModifiedFiles"), src.indexOf("function shouldRunReleaseChecks"));
	// when: retrieving modified files
	// then: show-ref guards the fetch
	assert.match(fn, /git show-ref --verify --quiet refs\/remotes\/origin\//);
	assert.ok(fn.indexOf("git show-ref") < fn.indexOf("git fetch"));
});
