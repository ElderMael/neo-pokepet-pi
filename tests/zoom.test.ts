import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-zoom-home-"));
process.env.HOME = homeDir;
process.env.PI_POKEPET_SESSIONS_DIR = join(homeDir, "sessions");
const configFile = join(homeDir, ".pi", "agent", "neopokepetpi.json");
mkdirSync(join(homeDir, ".pi", "agent"), { recursive: true });
test.after(() => rmSync(homeDir, { recursive: true, force: true }));

function writeConfig(value: unknown): void {
	writeFileSync(configFile, JSON.stringify(value));
}

test("should clamp and snap zoom to 0.5–2.0 step 0.1", async () => {
	// given zoom values inside, outside and on the step
	const { clampZoom, parseZoom } = await import("../extensions/config.ts");
	// when clamping and parsing
	// then out-of-range values clamp and off-step values snap
	assert.equal(clampZoom(1.0), 1.0);
	assert.equal(clampZoom(0.5), 0.5);
	assert.equal(clampZoom(2.0), 2.0);
	assert.equal(clampZoom(0.1), 0.5);
	assert.equal(clampZoom(3), 2.0);
	assert.equal(clampZoom(1.55), 1.6);
	assert.equal(clampZoom(Number.NaN), 1.0);
	assert.equal(parseZoom("1.5"), 1.5);
	assert.equal(parseZoom("abc"), null);
	assert.equal(parseZoom(""), null);
});

test("should persist zoom via setZoom, preserving other fields", async () => {
	// given a config with feed.amount 55
	writeConfig({ feed: { amount: 55 } });
	const { setZoom, loadConfig } = await import("../extensions/config.ts");
	// when setting 1.5, then 3, then NaN
	assert.equal(setZoom(1.5, configFile).zoom, 1.5);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 1.5);
	assert.equal(setZoom(3, configFile).zoom, 2.0);
	assert.equal(setZoom(Number.NaN, configFile).zoom, 2.0); // no write
	assert.equal(loadConfig(configFile).feed.amount, 55);
	// when pinning mtime and setting NaN
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	setZoom(Number.NaN, configFile);
	const { statSync } = await import("node:fs");
	assert.equal(statSync(configFile).mtime.getTime(), when.getTime());
	assert.ok(readFileSync(configFile, "utf8").includes('"zoom": 2'));
});

test("should scale nativeImageBudget by preset × zoom, 1.0 exact", async () => {
	// given native budgets at several zooms
	const { nativeImageBudget } = await import("../extensions/petdex-widget.ts");
	// when measuring small and large at 0.5, 1.0, 1.5 and 2.0
	// then zoom 1.0 is v0.2.10 and other zooms scale the preset
	assert.deepEqual(nativeImageBudget("small", 40, 1.0), { maxWidthCells: 10, maxHeightCells: 3 });
	assert.deepEqual(nativeImageBudget("small", 40, 0.5), { maxWidthCells: 5, maxHeightCells: 2 });
	assert.deepEqual(nativeImageBudget("small", 40, 2.0), { maxWidthCells: 20, maxHeightCells: 6 });
	assert.deepEqual(nativeImageBudget("large", 40, 0.5), { maxWidthCells: 9, maxHeightCells: 3 });
	assert.deepEqual(nativeImageBudget("large", 40, 1.5), { maxWidthCells: 27, maxHeightCells: 9 });
	assert.deepEqual(nativeImageBudget("large", 40, 2.0), { maxWidthCells: 36, maxHeightCells: 12 });
	assert.deepEqual(nativeImageBudget("small", 12, 1.0), { maxWidthCells: 10, maxHeightCells: 3 });
});

test("should scale ANSI target width and max rows by preset × zoom", async () => {
	// given the ANSI dimension helpers
	const { targetWidth, maxRowsForSize } = await import("../extensions/petdex-renderer.ts");
	// when measuring small and large at 0.5, 1.0 and 2.0
	// then zoom 1.0 is v0.2.10 and other zooms scale the preset
	assert.equal(targetWidth("small", 72, 1.0), 26);
	assert.equal(targetWidth("large", 72, 1.0), 40);
	assert.equal(targetWidth("small", 72, 0.5), 13);
	assert.equal(targetWidth("large", 72, 2.0), 72); // capped by maxColumns
	assert.equal(maxRowsForSize("small", 1.0), 5);
	assert.equal(maxRowsForSize("large", 1.0), 7);
	assert.equal(maxRowsForSize("small", 0.5), 3);
	assert.equal(maxRowsForSize("large", 0.5), 4);
	assert.equal(maxRowsForSize("small", 2.0), 10);
	assert.equal(maxRowsForSize("large", 2.0), 14);
});

test("should render ANSI frames at zoom 0.5 and 2.0 with distinct cache keys", async () => {
	// given a 72×81 atlas
	const { renderPetdexPetForColumns } = await import("../extensions/petdex-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-zoom-render-"));
	const spritePath = join(dir, "spritesheet.png");
	await sharp({ create: { width: 72, height: 81, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
		.png()
		.toFile(spritePath);
	const pet = {
		slug: "zoom-pet",
		dir,
		metadata: { id: "zoom-pet", displayName: "Zoom", description: "x", spritesheetPath: "spritesheet.png" },
		spritesheetPath: spritePath,
	} as never;
	try {
		// when rendering small at 1.0, 0.5 and 2.0
		const base = await renderPetdexPetForColumns(pet, "small", 72, undefined, 1.0);
		const half = await renderPetdexPetForColumns(pet, "small", 72, undefined, 0.5);
		const double = await renderPetdexPetForColumns(pet, "small", 72, undefined, 2.0);
		// then rows and zoom follow the preset × zoom, never stale-cached
		assert.equal(base.zoom, 1.0);
		assert.equal(base.maxRows, 5);
		assert.equal(half.zoom, 0.5);
		assert.equal(half.maxRows, 3);
		assert.ok((half.frames.idle[0]?.length ?? 99) <= 3);
		assert.equal(double.zoom, 2.0);
		assert.equal(double.maxRows, 10);
		assert.ok((double.frames.idle[0]?.length ?? 0) > (half.frames.idle[0]?.length ?? 0));
		assert.notDeepEqual(double.frames.idle[0], half.frames.idle[0]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("should gate ASCII large art on preset × zoom", async () => {
	// given ASCII state and zoom via config
	const { renderAsciiFrame } = await import("../extensions/render.ts");
	const { state } = await import("../extensions/state.ts");
	const { clearConfigCache } = await import("../extensions/config.ts");
	state.asciiPetKey = "pikachu";
	state.mood = "idle";
	state.frameIdx = 0;
	state.energy = 85;
	// when zoom is 1.0, then small at 2.0, then large at 0.5
	writeConfig({ zoom: 1.0 });
	clearConfigCache(configFile);
	state.size = "small";
	assert.equal(renderAsciiFrame().length, 3);
	state.size = "large";
	assert.equal(renderAsciiFrame().length, 16);
	writeConfig({ zoom: 2.0 });
	clearConfigCache(configFile);
	state.size = "small";
	assert.equal(renderAsciiFrame().length, 16);
	writeConfig({ zoom: 0.5 });
	clearConfigCache(configFile);
	state.size = "large";
	assert.equal(renderAsciiFrame().length, 3);
	state.size = "small";
});

test("should set zoom via /pet zoom, clamp and persist", async () => {
	// given a captured command context
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: { msg: string; level: string }[] = [];
	const ctx = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		hasUI: true,
		ui: {
			notify: (msg: string, level: string) => notified.push({ msg, level }),
			setWidget: () => {},
		},
	} as never;
	writeConfig({ feed: { amount: 42 } });
	// when handling zoom 1.5, then 3, then abc
	await handlePetCommand("zoom 1.5", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 1.5);
	await handlePetCommand("zoom 3", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 2.0);
	await handlePetCommand("zoom abc", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 2.0);
	assert.equal(notified.at(-1)?.level, "error");
	assert.equal(notified.at(-2)?.level, "info");
});

test("should clamp zoom in loadConfig, not fall back to 1.0", async () => {
	// given a config file with out-of-range or off-step zoom
	const { loadConfig, clearConfigCache } = await import("../extensions/config.ts");
	// when loading each value
	for (const [raw, expected] of [
		[3, 2.0],
		[1.55, 1.6],
		[0.1, 0.5],
		[-1, 0.5],
		[2.1, 2.0],
	] as const) {
		writeConfig({ zoom: raw });
		clearConfigCache(configFile);
		// then loadConfig clamps and snaps to the 0.1 step
		assert.equal(loadConfig(configFile).zoom, expected, `zoom ${raw}`);
	}
});

test("should parse raw zoom numbers without clamping", async () => {
	// given zoom argument strings
	const { parseZoom } = await import("../extensions/config.ts");
	// when parsing
	// then numbers pass through raw and non-numbers are null
	assert.equal(parseZoom(" 1.55 "), 1.55);
	assert.equal(parseZoom("3"), 3);
	assert.equal(parseZoom("-1"), -1);
	assert.equal(parseZoom("1."), null);
	assert.equal(parseZoom(".5"), null);
	assert.equal(parseZoom("1e1"), null);
	assert.equal(parseZoom("1.5x"), null);
});

test("should clamp and snap via /pet zoom, bare zoom errors without writing", async () => {
	// given a captured command context
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: { msg: string; level: string }[] = [];
	const ctx = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		hasUI: true,
		ui: {
			notify: (msg: string, level: string) => notified.push({ msg, level }),
			setWidget: () => {},
		},
	} as never;
	writeConfig({ feed: { amount: 42 } });
	// when handling zoom 1.55, then 0.1, then -1, then bare zoom
	await handlePetCommand("zoom 1.55", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 1.6);
	await handlePetCommand("zoom 0.1", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 0.5);
	await handlePetCommand("zoom -1", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 0.5);
	await handlePetCommand("zoom", ctx);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).zoom, 0.5);
	assert.equal(notified.at(-1)?.level, "error");
});

test("should validate readCachedPet zoom, size, bounds and frames", async () => {
	// given a valid cached pet file, then one mutated field at a time
	const { readCachedPet, PETDEX_STATES, PETDEX_FRAME_COUNTS } = await import("../extensions/petdex-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-zoom-cache-"));
	const valid = {
		slug: "p",
		displayName: "P",
		size: "small",
		maxColumns: 72,
		maxRows: 5,
		zoom: 1.0,
		frames: Object.fromEntries(PETDEX_STATES.map((s) => [s, [["x"]]])),
	};
	const write = (name: string, value: unknown) => {
		const path = join(dir, name);
		writeFileSync(path, JSON.stringify(value));
		return path;
	};
	try {
		// when reading the valid cache
		assert.ok(readCachedPet(write("ok.json", valid)));
		// then each bad field is rejected
		assert.equal(readCachedPet(write("size.json", { ...valid, size: "huge" })), undefined);
		assert.equal(readCachedPet(write("zoom-step.json", { ...valid, zoom: 1.05 })), undefined);
		assert.equal(readCachedPet(write("zoom-high.json", { ...valid, zoom: 3 })), undefined);
		assert.equal(readCachedPet(write("zoom-low.json", { ...valid, zoom: 0.4 })), undefined);
		assert.equal(readCachedPet(write("zoom-missing.json", { ...valid, zoom: undefined })), undefined);
		assert.equal(readCachedPet(write("cols-high.json", { ...valid, maxColumns: 73 })), undefined);
		assert.equal(readCachedPet(write("cols-low.json", { ...valid, maxColumns: 11 })), undefined);
		assert.equal(readCachedPet(write("cols-frac.json", { ...valid, maxColumns: 72.5 })), undefined);
		assert.equal(readCachedPet(write("rows-high.json", { ...valid, maxRows: 15 })), undefined);
		assert.equal(readCachedPet(write("rows-low.json", { ...valid, maxRows: 1 })), undefined);
		const tooMany = Array.from({ length: PETDEX_FRAME_COUNTS.idle + 1 }, () => ["x"]);
		assert.equal(
			readCachedPet(write("frames-many.json", { ...valid, frames: { ...valid.frames, idle: tooMany } })),
			undefined,
		);
		assert.equal(
			readCachedPet(
				write("frame-long.json", { ...valid, frames: { ...valid.frames, idle: [["x", "x", "x", "x", "x", "x"]] } }),
			),
			undefined,
		);
		assert.equal(
			readCachedPet(write("frame-extra.json", { ...valid, frames: { ...valid.frames, bogus: [["x"]] } })),
			undefined,
		);
		const missing = { ...valid.frames };
		delete (missing as Record<string, unknown>).idle;
		assert.equal(readCachedPet(write("frame-missing.json", { ...valid, frames: missing })), undefined);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("should key the native disk cache by preset and zoom", async () => {
	// given a 72×81 atlas
	const { prepareNativePetdexPet } = await import("../extensions/petdex-native-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-zoom-native-"));
	const spritePath = join(dir, "spritesheet.png");
	await sharp({ create: { width: 72, height: 81, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } })
		.png()
		.toFile(spritePath);
	const pet = {
		slug: "zoom-native",
		dir,
		metadata: { id: "zoom-native", displayName: "Zoom", description: "x", spritesheetPath: "spritesheet.png" },
		spritesheetPath: spritePath,
	} as never;
	try {
		// when preparing small@1.0, small@2.0, large@1.0 and large@2.0
		const smallOne = await prepareNativePetdexPet(pet, "small", 1.0);
		const smallTwo = await prepareNativePetdexPet(pet, "small", 2.0);
		const largeOne = await prepareNativePetdexPet(pet, "large", 1.0);
		const largeTwo = await prepareNativePetdexPet(pet, "large", 2.0);
		const again = await prepareNativePetdexPet(pet, "small", 1.0);
		// then each preset×zoom has its own cache key, and repeats hit it
		assert.equal(smallOne.size, "small");
		assert.equal(smallOne.zoom, 1.0);
		assert.equal(again.cacheKey, smallOne.cacheKey);
		assert.notEqual(smallTwo.cacheKey, smallOne.cacheKey);
		assert.notEqual(largeOne.cacheKey, smallOne.cacheKey);
		assert.notEqual(largeTwo.cacheKey, largeOne.cacheKey);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("should invalidate terminal-sprite prepare when zoom changes", async () => {
	// given a local Petdex pet and trueColor-only capabilities
	process.env.PI_POKEPET_PETDEX_DIR = join(homeDir, ".codex", "pets");
	const { prepareTerminalSprite, terminalSprite, resetTerminalSprite } = await import(
		"../extensions/terminal-sprite.ts"
	);
	const { setNativeImageCapabilitiesForTests } = await import("../extensions/petdex-widget.ts");
	const { state } = await import("../extensions/state.ts");
	const { clearConfigCache } = await import("../extensions/config.ts");
	const petDir = join(homeDir, ".codex", "pets", "zoom-sprite");
	mkdirSync(petDir, { recursive: true });
	writeFileSync(
		join(petDir, "pet.json"),
		JSON.stringify({ id: "zoom-sprite", displayName: "Zoom", description: "x", spritesheetPath: "spritesheet.png" }),
	);
	await sharp({ create: { width: 72, height: 81, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
		.png()
		.toFile(join(petDir, "spritesheet.png"));
	setNativeImageCapabilitiesForTests({ images: null, trueColor: true, hyperlinks: true });
	state.style = "terminal";
	state.imagePetSlug = "zoom-sprite";
	state.size = "small";
	resetTerminalSprite();
	// when preparing at zoom 1.0, then 2.0, then 2.0 again
	writeConfig({ zoom: 1.0 });
	clearConfigCache(configFile);
	await prepareTerminalSprite();
	const firstKey = terminalSprite.petKey;
	assert.equal(firstKey?.zoom, 1.0);
	assert.equal(terminalSprite.ansiPet?.maxRows, 5);
	writeConfig({ zoom: 2.0 });
	clearConfigCache(configFile);
	await prepareTerminalSprite();
	// then the second prepare re-renders at the new zoom
	assert.equal(terminalSprite.petKey?.zoom, 2.0);
	assert.equal(terminalSprite.ansiPet?.maxRows, 10);
	assert.notEqual(terminalSprite.ansiPet, undefined);
	const secondKey = terminalSprite.petKey;
	await prepareTerminalSprite();
	// then an unchanged zoom keeps the same petKey object (early return)
	assert.equal(terminalSprite.petKey, secondKey);
	assert.notEqual(secondKey, firstKey);
	state.style = "ascii";
});

test("should gate large art iff preset × zoom is at least 2", async () => {
	// given the large-art gate
	const { usesLargeArt } = await import("../extensions/config.ts");
	// when checking boundary pairs
	// then only scale ≥ 2 uses large art
	assert.equal(usesLargeArt("small", 1.9), false);
	assert.equal(usesLargeArt("small", 2.0), true);
	assert.equal(usesLargeArt("large", 0.9), false);
	assert.equal(usesLargeArt("large", 1.0), true);
	assert.equal(usesLargeArt("large", 0.5), false);
});

test("should keep petKey and decodedKey zoom-invariant only at the same zoom", async () => {
	// given a local Petdex pet and kitty capabilities
	process.env.PI_POKEPET_PETDEX_DIR = join(homeDir, ".codex", "pets");
	const { prepareTerminalSprite, terminalSprite, resetTerminalSprite } = await import(
		"../extensions/terminal-sprite.ts"
	);
	const { setNativeImageCapabilitiesForTests } = await import("../extensions/petdex-widget.ts");
	const { state } = await import("../extensions/state.ts");
	const { clearConfigCache } = await import("../extensions/config.ts");
	const petDir = join(homeDir, ".codex", "pets", "zoom-decode");
	mkdirSync(petDir, { recursive: true });
	writeFileSync(
		join(petDir, "pet.json"),
		JSON.stringify({ id: "zoom-decode", displayName: "Zoom", description: "x", spritesheetPath: "spritesheet.png" }),
	);
	await sharp({ create: { width: 72, height: 81, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } } })
		.png()
		.toFile(join(petDir, "spritesheet.png"));
	setNativeImageCapabilitiesForTests({ images: "kitty", trueColor: true, hyperlinks: true });
	state.style = "terminal";
	state.imagePetSlug = "zoom-decode";
	state.size = "small";
	resetTerminalSprite();
	// when preparing small at zoom 1.0
	writeConfig({ zoom: 1.0 });
	clearConfigCache(configFile);
	await prepareTerminalSprite();
	const firstKey = terminalSprite.petKey;
	const firstNative = terminalSprite.nativePet;
	const firstCacheKey = firstNative?.cacheKey;
	assert.equal(firstKey?.zoom, 1.0);
	assert.equal(terminalSprite.decodedKey?.zoom, 1.0);
	assert.equal(firstNative?.size, "small");
	// then clearing only nativePet restores it from the decoded memo
	terminalSprite.nativePet = undefined;
	await prepareTerminalSprite();
	assert.equal(terminalSprite.nativePet, firstNative);
	assert.equal(terminalSprite.petKey, firstKey);
	// when preparing small at zoom 2.0, then large at zoom 1.0
	writeConfig({ zoom: 2.0 });
	clearConfigCache(configFile);
	await prepareTerminalSprite();
	const smallTwoKey = terminalSprite.petKey;
	const smallTwoNative = (
		terminalSprite as { nativePet: import("../extensions/petdex-native-renderer.ts").NativeRenderedPet | undefined }
	).nativePet;
	const smallTwoCacheKey = smallTwoNative?.cacheKey;
	assert.equal(smallTwoKey?.zoom, 2.0);
	assert.equal(terminalSprite.decodedKey?.zoom, 2.0);
	assert.notEqual(smallTwoCacheKey, firstCacheKey);
	state.size = "large";
	writeConfig({ zoom: 1.0 });
	clearConfigCache(configFile);
	await prepareTerminalSprite();
	// then small@2.0 and large@1.0 have different keys, both distinct from small@1.0
	assert.equal(terminalSprite.petKey?.size, "large");
	assert.equal(terminalSprite.petKey?.zoom, 1.0);
	const largeNative = (
		terminalSprite as { nativePet: import("../extensions/petdex-native-renderer.ts").NativeRenderedPet | undefined }
	).nativePet;
	assert.notEqual(largeNative?.cacheKey, smallTwoCacheKey);
	assert.notEqual(largeNative?.cacheKey, firstCacheKey);
	assert.notEqual(smallTwoKey, firstKey);
	state.size = "small";
	state.style = "ascii";
});
