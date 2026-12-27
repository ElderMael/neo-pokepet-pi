import "./helpers/home.ts";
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
	const colors = await import("../extensions/colors.ts");
	const render = await import("../extensions/render.ts");
	const usage = await import("../extensions/usage.ts");
	const custom = await import("../extensions/custom-bars.ts");
	const { state } = await import("../extensions/state.ts");
	const { defaultConfig, resolveConfig } = await import("../extensions/config.ts");
	return { ...colors, ...render, ...usage, ...custom, state, defaultConfig, resolveConfig };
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

test("should render energy through themedBar honouring pct, cap, glyphs and thresholds", async () => {
	// given energy 50, a cap of 100 and a 50 threshold
	const { statusMeterLines, c, state, defaultConfig } = await load();
	state.energy = 50;
	// when replacing energy with a #/- bar
	const rows = statusMeterLines({ ...defaultConfig().bars, colors: {} }, {}, [
		{
			id: "energy",
			label: "energy",
			source: "energy",
			cap: 100,
			cells: 4,
			glyphs: { filled: "#", empty: "-" },
			thresholds: [{ pct: 50 }],
		},
	]);
	// then 50/100 renders ##-- in the 214 band, not dim
	assert.match(rows[0]!, /##--/);
	assert.ok(rows[0]!.includes(c(214, "##--")), rows[0]);
	assert.ok(rows[0]!.includes("50"), rows[0]);
});

test("should fall back to energy and week cells for energy and costWeek", async () => {
	// given energy 4 cells and week 8 cells, distinct from h5 6
	const { statusMeterLines, bar, c, invalidateUsageCache, state, defaultConfig } = await load();
	state.energy = 50;
	invalidateUsageCache();
	const bars = { ...defaultConfig().bars, cells: { energy: 4, h5: 6, week: 8 } };
	// when rendering energy and costWeek without per-bar cells
	const rows = statusMeterLines(bars, {}, [
		{ id: "energy", label: "energy", source: "energy" },
		{ id: "cost-week", label: "cw", source: "costWeek" },
	]);
	// then energy uses 4 cells and costWeek uses 8, not 6
	assert.ok(rows[0]!.includes(bar(50, 4)), rows[0]);
	assert.ok(rows[1]!.includes(c(84, bar(0, 8))), rows[1]);
	assert.ok(!rows[1]!.includes(c(84, bar(0, 6))), rows[1]);
});

test("should clamp customBarValue window to the single 30-day bound", async () => {
	// given a window far beyond 30 days
	const { customBarValue, MAX_WINDOW_MS } = await load();
	// when valuing a bar directly, bypassing config
	const got = customBarValue({ id: "x", label: "X", source: "h5", window: 999999 });
	// then windowMs is the bound, not 999999 minutes
	assert.equal(got.windowMs, MAX_WINDOW_MS);
});

test("should give cost bars pct 0 when no cap is set", async () => {
	// given a $1 entry in the last 5h and no cap
	const { customBarValue, invalidateUsageCache } = await load();
	writeSessions([entry(30 * 60_000, 1000, 1.0)]);
	invalidateUsageCache();
	// when valuing a cost bar without a cap
	const got = customBarValue({ id: "cost", label: "cost", source: "costH5" });
	// then value is $1 but pct and cap are 0, not 100
	assert.equal(got.value, 1);
	assert.equal(got.cap, 0);
	assert.equal(got.pct, 0);
});

test("should strip C1 and bidi chars from label and glyphs", async () => {
	// given a label and glyphs with C1 and bidi controls
	const { resolveConfig } = await load();
	// when resolving
	const config = resolveConfig({
		customBars: [
			{
				id: "co\u0085st",
				label: "co\u202est",
				source: "costH5",
				glyphs: { filled: "\u0085#\u2066", empty: "\u200f-\u009f" },
			},
		],
	});
	// then the controls are stripped, not kept
	assert.deepEqual(config.customBars, [
		{ id: "cost", label: "cost", source: "costH5", glyphs: { filled: "#", empty: "-" } },
	]);
});

test("should validate resolveCustomBars bounds", async () => {
	// given unvalidated bars: bad fields, duplicates, over the cap
	const { resolveCustomBars } = await load();
	// when resolving directly, bypassing config
	const many = Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, label: "B", source: "week" }));
	const got = resolveCustomBars([
		null,
		{ id: "", label: "X", source: "week" },
		{
			id: "a",
			label: "A",
			source: "h5",
			window: 43201,
			cap: 0,
			cells: 33,
			glyphs: { filled: "", empty: "-" },
			thresholds: [{ pct: 101 }, { pct: 50 }],
		},
		{ id: "a", label: "dup", source: "week" },
		{ id: "b", label: "B", source: "week", cap: 1e13, cells: 0, visible: "yes" },
		...many,
	]);
	// then bad optional fields drop, first id wins, input caps at 20
	assert.deepEqual(got.bars[0], { id: "a", label: "A", source: "h5", thresholds: [{ pct: 50 }] });
	assert.deepEqual(got.bars[1], { id: "b", label: "B", source: "week" });
	assert.equal(got.bars.length, 17);
	assert.equal(resolveCustomBars(many).bars.length, 20);
	assert.deepEqual(resolveCustomBars(null), { bars: [], warnings: [] });
});

test("should validate customBarValue cap and source bounds", async () => {
	// given 1M tokens in the last 5h and a state cap of 10M
	const { customBarValue, invalidateUsageCache, state, FIVE_HOURS_MS, WEEK_MS } = await load();
	state.cap5h = 10_000_000;
	writeSessions([entry(30 * 60_000, 1_000_000, 1.0)]);
	invalidateUsageCache();
	// when valuing with a zero, huge and unknown cap/source
	const zeroCap = customBarValue({ id: "x", label: "X", source: "h5", cap: 0 });
	const hugeCap = customBarValue({ id: "x", label: "X", source: "h5", cap: 1e13 });
	const unknown = customBarValue({ id: "x", label: "X", source: "nope" });
	const badWindow = customBarValue({ id: "x", label: "X", source: "h5", window: -5 });
	// then bad caps fall back to the state cap, unknown source is empty
	assert.equal(zeroCap.cap, 10_000_000);
	assert.equal(zeroCap.pct, 10);
	assert.equal(hugeCap.cap, 10_000_000);
	assert.deepEqual(unknown, { value: 0, pct: 0, windowMs: WEEK_MS, cap: 0 });
	assert.equal(badWindow.windowMs, FIVE_HOURS_MS);
});

test("should pass a production warn sink at every statusMeterLines call site", async () => {
	// given the render source
	const { readFileSync } = await import("node:fs");
	const { fileURLToPath } = await import("node:url");
	const source = readFileSync(fileURLToPath(new URL("../extensions/render.ts", import.meta.url)), "utf8");
	// when inspecting the call sites
	const sites = source.matchAll(/statusMeterLines\(undefined, undefined, undefined, warnMeter, showLimits\)/g);
	// then all three production sites pass warnMeter, defined as a UI notify sink
	assert.equal([...sites].length, 3);
	assert.match(source, /const warnMeter = \(message: string\) => runtime\.ctxRef\?\.ui\.notify/);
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
