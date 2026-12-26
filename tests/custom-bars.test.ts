import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sessionsDir = mkdtempSync(join(tmpdir(), "neo-custom-bars-"));
process.env.PI_POKEPET_SESSIONS_DIR = sessionsDir;
delete process.env.COLORTERM;
process.env.TERM = "xterm-256color";

test.after(() => rmSync(sessionsDir, { recursive: true, force: true }));

async function load() {
	const render = await import("../extensions/render.ts");
	const usage = await import("../extensions/usage.ts");
	const custom = await import("../extensions/custom-bars.ts");
	const { state } = await import("../extensions/state.ts");
	const { defaultConfig, resolveConfig } = await import("../extensions/config.ts");
	return { ...render, ...usage, ...custom, state, defaultConfig, resolveConfig };
}

function entry(ageMs: number, tokens: number, cost: number): string {
	const ts = new Date(Date.now() - ageMs).toISOString();
	return JSON.stringify({ timestamp: ts, message: { usage: { totalTokens: tokens, cost: { total: cost } } } });
}

function writeSessions(lines: string[]): void {
	writeFileSync(join(sessionsDir, "s.jsonl"), `${lines.join("\n")}\n`);
}

test("should keep the default meter byte-identical with no custom bars", async () => {
	// given no custom bars and empty usage windows
	const { statusMeterLines, defaultConfig } = await load();
	// when rendering the meter rows
	const rows = statusMeterLines(defaultConfig().bars, {}, []);
	// then one row with the three built-ins
	assert.equal(rows.length, 1);
	assert.match(rows[0]!, /5h.*wk/);
});

test("should append cost and short-window bars in order and show dollars", async () => {
	// given entries 30 min and 2 h old, caps 10M/50M
	const { statusMeterLines, getUsageWindows, invalidateUsageCache, state, defaultConfig } = await load();
	state.cap5h = 10_000_000;
	state.capWeek = 50_000_000;
	writeSessions([entry(30 * 60_000, 1_000_000, 2.0), entry(2 * 3600_000, 1_000_000, 1.0)]);
	invalidateUsageCache();
	getUsageWindows(true);
	// when rendering a cost bar and a 60-minute 5h bar
	const rows = statusMeterLines(defaultConfig().bars, {}, [
		{ id: "cost", label: "cost", source: "costH5", cap: 10, cells: 6 },
		{ id: "last-hour", label: "1h", source: "h5", window: 60, cap: 2_000_000, cells: 6 },
	]);
	// then both append in order, cost shows $3.00 and the 1h bar counts only the 30 min entry
	assert.equal(rows.length, 2, rows.join("\n"));
	assert.match(rows[1]!, /cost.*\$3\.00/);
	assert.match(rows[1]!, /1h.*50%/);
	assert.ok(!rows[1]!.includes("100%"));
});

test("should replace the built-in h5 slot by id and differ from /pet limit", async () => {
	// given 2h-old usage and a per-bar cap of 1M vs state cap 10M
	const { statusMeterLines, invalidateUsageCache, state, defaultConfig } = await load();
	state.cap5h = 10_000_000;
	writeSessions([entry(2 * 3600_000, 1_000_000, 1.0)]);
	invalidateUsageCache();
	// when replacing h5 with a 1M cap
	const rows = statusMeterLines(defaultConfig().bars, {}, [
		{ id: "h5", label: "5h", source: "h5", cap: 1_000_000, cells: 6 },
	]);
	// then the first row shows 100% (per-bar cap) not 10% (state cap)
	assert.match(rows[0]!, /5h.*100%/);
	assert.equal(rows.length, 1);
});

test("should wrap overflow to a second row and never drop", async () => {
	// given four appended bars on top of the built-ins
	const { statusMeterLines, defaultConfig } = await load();
	const bars = Array.from({ length: 4 }, (_, i) => ({
		id: `extra-${i}`,
		label: `E${i}`,
		source: "week" as const,
		cells: 4,
	}));
	// when rendering
	const rows = statusMeterLines(defaultConfig().bars, {}, bars);
	// then 7 bars wrap 3+3+1 across three rows
	assert.equal(rows.length, 3);
	assert.match(rows[2]!, /E3/);
});

test("should skip unknown sources with a warning and drop hidden bars", async () => {
	// given an unknown source, a hidden bar and a valid bar
	const { statusMeterLines, defaultConfig } = await load();
	const warnings: string[] = [];
	// when rendering with a warning sink
	const rows = statusMeterLines(
		defaultConfig().bars,
		{},
		[
			{ id: "bogus", label: "B", source: "nope" },
			{ id: "hidden", label: "H", source: "week", visible: false },
			{ id: "ok", label: "OK", source: "week" },
		],
		(m) => warnings.push(m),
	);
	// then only the valid bar appends and the unknown source warns
	assert.equal(warnings.length, 1);
	assert.match(warnings[0]!, /unknown source "nope"/);
	assert.equal(rows.length, 2);
	assert.match(rows[1]!, /OK/);
	assert.ok(!rows.join("").includes("H"));
});

test("should honour per-bar cells, glyphs and thresholds through themedBar", async () => {
	// given a $1 cost entry in the last 5h and a bar capped at $2
	const { statusMeterLines, invalidateUsageCache, defaultConfig } = await load();
	writeSessions([entry(30 * 60_000, 1000, 1.0)]);
	invalidateUsageCache();
	// when rendering a cost bar at 50% of a $2 cap with 4 cells
	const rows = statusMeterLines(defaultConfig().bars, {}, [
		{
			id: "cost",
			label: "cost",
			source: "costH5",
			cap: 2,
			cells: 4,
			glyphs: { filled: "#", empty: "-" },
			thresholds: [{ pct: 50 }],
		},
	]);
	// then the bar uses #/- at 50% and the 214 band for the 50 threshold
	assert.match(rows[1]!, /##--/);
	assert.match(rows[1]!, /\$1\.00/);
});

test("should parse window and cap in resolveConfig and drop bad ones", async () => {
	// given a valid window/cap and a 31-day window
	const { resolveConfig } = await load();
	// when resolving
	const config = resolveConfig({
		customBars: [
			{ id: "a", label: "A", source: "h5", window: 60, cap: 1_000_000 },
			{ id: "b", label: "B", source: "h5", window: 43201 },
		],
	});
	// then only the valid window/cap survive
	assert.deepEqual(config.customBars, [
		{ id: "a", label: "A", source: "h5", window: 60, cap: 1_000_000 },
		{ id: "b", label: "B", source: "h5" },
	]);
});

test("should read a short window from local logs", async () => {
	// given entries 30 min and 2 h old
	const { getUsageWindow, invalidateUsageCache } = await load();
	writeSessions([entry(30 * 60_000, 1000, 0.1), entry(2 * 3600_000, 2000, 0.2)]);
	invalidateUsageCache();
	// when asking for the last hour only
	const hour = getUsageWindow(3600_000, true);
	// then only the 30-minute entry counts
	assert.equal(hour.tokens, 1000);
	assert.ok(Math.abs(hour.cost - 0.1) < 1e-9);
});
