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
	assert.equal(config.zoom, 1.0);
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
