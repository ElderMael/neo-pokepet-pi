import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-config-home-"));
process.env.HOME = homeDir;
test.after(() => rmSync(homeDir, { recursive: true, force: true }));

const configFile = join(homeDir, ".pi", "agent", "neopokepetpi.json");

test("should default when the config file is missing", async () => {
	// given no config file
	const { loadConfig, defaultConfig } = await import("../extensions/config.ts");
	// when loading
	// then the built-in defaults are returned
	assert.deepEqual(loadConfig(configFile), defaultConfig());
	assert.equal(loadConfig(configFile).feed.amount, 30);
});

test("should fall back per-field, not whole-file, on invalid values", async () => {
	// given a config with a bad feed.amount and a good bars.cells.energy
	mkdirSync(join(homeDir, ".pi", "agent"), { recursive: true });
	writeFileSync(
		configFile,
		JSON.stringify({ feed: { amount: "lots" }, bars: { cells: { energy: 9 } }, zoom: 99, unknownKey: true }),
	);
	const { loadConfig } = await import("../extensions/config.ts");
	// when loading
	const config = loadConfig(configFile);
	// then only the invalid fields fall back; unknown keys are ignored
	assert.equal(config.feed.amount, 30);
	assert.equal(config.bars.cells.energy, 9);
	assert.equal(config.zoom, 2.0); // 99 clamps to 2.0
	assert.equal("unknownKey" in config, false);
});

test("should return defaults on corrupt JSON and keep valid thresholds only", async () => {
	// given corrupt JSON, then a config with one bad threshold
	writeFileSync(configFile, "{not json");
	const { loadConfig } = await import("../extensions/config.ts");
	assert.equal(loadConfig(configFile).feed.amount, 30);
	writeFileSync(configFile, JSON.stringify({ bars: { thresholds: [{ pct: 70 }, { pct: 150 }] } }));
	// when loading
	// then the valid threshold survives and the invalid one is dropped
	assert.deepEqual(loadConfig(configFile).bars.thresholds, [{ pct: 70 }]);
});

test("should write atomically and leave no tmp file", async () => {
	// given a fresh config path
	const { saveConfig, loadConfig } = await import("../extensions/config.ts");
	const config = loadConfig(configFile);
	config.feed.amount = 42;
	// when saving
	saveConfig(config, configFile);
	// then only the final file exists and parses
	assert.equal(existsSync(`${configFile}.tmp`), false);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 42);
});

test("should clamp and persist via setFeedAmount, preserving other fields", async () => {
	// given a config with a custom glyph
	writeFileSync(configFile, JSON.stringify({ bars: { glyphs: { filled: "X", empty: "Y" } } }));
	const { setFeedAmount } = await import("../extensions/config.ts");
	// when setting 999, then -5
	assert.equal(setFeedAmount(999, configFile).feed.amount, 100);
	assert.equal(setFeedAmount(-5, configFile).feed.amount, 0);
	// then the clamped value persisted and other fields kept
	const saved = JSON.parse(readFileSync(configFile, "utf8"));
	assert.equal(saved.feed.amount, 0);
	assert.equal(saved.bars.glyphs.filled, "X");
});

test("should clamp out-of-range feed.amount on load, not fall back to 30", async () => {
	// given feed.amount 150, then -5
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 150 } }));
	const { loadConfig, resolveConfig, clampFeedAmount, parseFeedAmount } = await import("../extensions/config.ts");
	// when loading / clamping / parsing
	// then finite values clamp to 0-100; non-finite falls back to 30
	assert.equal(loadConfig(configFile).feed.amount, 100);
	writeFileSync(configFile, JSON.stringify({ feed: { amount: -5 } }));
	assert.equal(loadConfig(configFile).feed.amount, 0);
	assert.equal(clampFeedAmount(150), 100);
	assert.equal(clampFeedAmount(-5), 0);
	assert.equal(clampFeedAmount(Number.NaN), 30);
	assert.equal(clampFeedAmount(Number.POSITIVE_INFINITY), 30);
	assert.equal(resolveConfig({ feed: { amount: "lots" } }).feed.amount, 30);
	assert.equal(parseFeedAmount("42"), 42);
	assert.equal(parseFeedAmount("abc"), null);
});

test("should no-op setFeedAmount on non-finite without writing", async () => {
	// given feed.amount 42 with a pinned mtime
	const { statSync, utimesSync } = await import("node:fs");
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 42 } }));
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	const { setFeedAmount } = await import("../extensions/config.ts");
	// when setting NaN
	const result = setFeedAmount(Number.NaN, configFile);
	// then the current amount is returned and the file is untouched
	assert.equal(result.feed.amount, 42);
	assert.equal(statSync(configFile).mtime.getTime(), when.getTime());
});

test("should use ~/.pi/agent/neopokepetpi.json by default", async () => {
	// given the default path
	const { configPath, CONFIG_FILENAME } = await import("../extensions/config.ts");
	// when resolving it
	// then it is the steered filename under .pi/agent
	assert.equal(CONFIG_FILENAME, "neopokepetpi.json");
	assert.equal(configPath(homeDir), join(homeDir, ".pi", "agent", "neopokepetpi.json"));
});

test("should not re-parse on unchanged mtime, invalidate on mtime change", async () => {
	// given a unique config file with feed.amount 11
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-cache-"));
	const file = join(dir, "neopokepetpi.json");
	writeFileSync(file, JSON.stringify({ feed: { amount: 11 } }));
	const { loadConfig, clearConfigCache } = await import("../extensions/config.ts");
	const { utimesSync } = await import("node:fs");
	const mtime = new Date(2000, 0, 1);
	utimesSync(file, mtime, mtime);
	clearConfigCache(file);
	assert.equal(loadConfig(file).feed.amount, 11);
	// when rewriting same-length content and restoring the same mtime
	writeFileSync(file, JSON.stringify({ feed: { amount: 22 } }));
	utimesSync(file, mtime, mtime);
	assert.equal(loadConfig(file).feed.amount, 11);
	// when advancing the mtime by one second
	utimesSync(file, new Date(mtime.getTime() + 1000), new Date(mtime.getTime() + 1000));
	assert.equal(loadConfig(file).feed.amount, 22);
	rmSync(dir, { recursive: true, force: true });
});

test("should apply updateConfig mutator and keep other fields", async () => {
	// given a config with feed.amount 55 and a custom glyph
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 55 }, bars: { glyphs: { filled: "X", empty: "Y" } } }));
	const { updateConfig } = await import("../extensions/config.ts");
	// when mutating only bars.cells
	const result = updateConfig((c) => {
		c.bars.cells.energy = 9;
	}, configFile);
	// then the mutation persisted alongside untouched fields
	assert.equal(result.bars.cells.energy, 9);
	assert.equal(result.feed.amount, 55);
	assert.equal(result.bars.glyphs.filled, "X");
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).bars.cells.energy, 9);
});

test("should keep the original file and clean tmp on a failed rename", async () => {
	// given the config path is a directory, so rename onto it fails
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-atomic-"));
	const file = join(dir, "neopokepetpi.json");
	mkdirSync(file, { recursive: true });
	const { saveConfig, defaultConfig } = await import("../extensions/config.ts");
	// when saving
	assert.throws(() => saveConfig(defaultConfig(), file));
	// then the directory remains and no unique tmp file is left
	const { readdirSync } = await import("node:fs");
	assert.equal(existsSync(file), true);
	assert.deepEqual(
		readdirSync(dir).filter((name) => name.endsWith(".tmp")),
		[],
	);
	rmSync(dir, { recursive: true, force: true });
});

test("should replace a symlink without touching its target and leave no tmp", async () => {
	// given a victim file and a symlink pointing at it
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-symlink-"));
	const victim = join(dir, "victim.json");
	const file = join(dir, "neopokepetpi.json");
	writeFileSync(victim, "victim");
	const { symlinkSync } = await import("node:fs");
	symlinkSync(victim, file);
	const { saveConfig, defaultConfig } = await import("../extensions/config.ts");
	// when saving
	saveConfig(defaultConfig(), file);
	// then the victim is untouched and the config is a regular file
	const { lstatSync, readdirSync } = await import("node:fs");
	assert.equal(readFileSync(victim, "utf8"), "victim");
	assert.equal(lstatSync(file).isSymbolicLink(), false);
	assert.deepEqual(
		readdirSync(dir).filter((name) => name.endsWith(".tmp")),
		[],
	);
	rmSync(dir, { recursive: true, force: true });
});

test("should fall back when the config exceeds 1 MiB", async () => {
	// given a >1 MiB file with a valid feed.amount
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-big-"));
	const file = join(dir, "neopokepetpi.json");
	writeFileSync(file, JSON.stringify({ feed: { amount: 77 }, pad: "x".repeat(1024 * 1024) }));
	const { loadConfig } = await import("../extensions/config.ts");
	// when loading
	assert.equal(loadConfig(file).feed.amount, 30);
	rmSync(dir, { recursive: true, force: true });
});

test("should bound cells, glyphs, messages and zoom step in resolveConfig", async () => {
	// given out-of-bound schema values alongside valid ones
	const { resolveConfig } = await import("../extensions/config.ts");
	const config = resolveConfig({
		bars: { cells: { energy: 33, h5: 6 }, glyphs: { filled: "xxxxx", empty: "░" } },
		messages: { pets: { pikachu: { mood: { idle: ["x".repeat(201)] }, workingVoices: ["ok"] } } },
		dialog: { placement: "sideways", position: "left" },
		zoom: 1.55,
		customBars: [{ id: "a", label: "A", source: "h5", cells: 99 }],
	});
	// when resolving
	// then bounds fall back per-field and only valid fields survive
	assert.equal(config.bars.cells.energy, 4);
	assert.equal(config.bars.cells.h5, 6);
	assert.equal(config.bars.glyphs.filled, "▓");
	assert.equal(config.bars.glyphs.empty, "░");
	assert.deepEqual(Object.keys(config.messages.pets.pikachu?.mood ?? {}), []);
	assert.deepEqual(config.messages.pets.pikachu?.workingVoices, ["ok"]);
	assert.equal(config.dialog.placement, "belowEditor");
	assert.equal(config.dialog.position, "left");
	assert.equal(config.zoom, 1.6); // 1.55 snaps to the 0.1 step
	assert.deepEqual(config.customBars, [{ id: "a", label: "A", source: "h5" }]);
	assert.equal(resolveConfig({ zoom: 1.5 }).zoom, 1.5);
	assert.equal(resolveConfig({ zoom: 0.5 }).zoom, 0.5);
	assert.equal(resolveConfig({ zoom: 2.0 }).zoom, 2.0);
	assert.equal(resolveConfig({ zoom: 2.1 }).zoom, 2.0);
	assert.equal(resolveConfig({ zoom: 0.1 }).zoom, 0.5);
	assert.equal(resolveConfig({ zoom: "1.5" }).zoom, 1.0);
});
