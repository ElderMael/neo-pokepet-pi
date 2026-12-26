import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sessionsDir = mkdtempSync(join(tmpdir(), "neo-bars-sessions-"));
process.env.PI_POKEPET_SESSIONS_DIR = sessionsDir;
delete process.env.COLORTERM;
process.env.TERM = "xterm-256color";

test.after(() => rmSync(sessionsDir, { recursive: true, force: true }));

async function load() {
	const colors = await import("../extensions/colors.ts");
	const render = await import("../extensions/render.ts");
	const { state } = await import("../extensions/state.ts");
	const { defaultConfig } = await import("../extensions/config.ts");
	return { ...colors, ...render, state, defaultConfig };
}

test("should render the v0.2.10 meter byte-identically with defaults", async () => {
	// given energy 50 and empty usage windows
	const { bar, c, dim, statusMeterLine, state, defaultConfig } = await load();
	state.energy = 50;
	state.cap5h = 10_000_000;
	state.capWeek = 50_000_000;
	// when rendering with the default (no-config) bars
	const got = statusMeterLine(defaultConfig().bars, {});
	// then it matches the hand-built v0.2.10 string
	const expected = `${c(203, "\u2665")}${dim(bar(50, 4))} ${dim("50")}  ${dim("5h")} ${c(84, bar(0, 6))} ${dim("0%")}  ${dim("wk")} ${c(84, bar(0, 6))} ${dim("0%")}`;
	assert.equal(got, expected);
});

test("should apply custom glyphs, cells and thresholds", async () => {
	// given custom glyphs, 8 cells and a 50 threshold
	const { c, statusMeterLine, usageBarColor, state, defaultConfig } = await load();
	const bars = {
		...defaultConfig().bars,
		glyphs: { filled: "#", empty: "-" },
		cells: { energy: 8, h5: 8, week: 8 },
		thresholds: [{ pct: 50 }],
	};
	state.energy = 50;
	// when rendering
	const got = statusMeterLine(bars, {});
	// then glyphs/cells apply and pct 0 stays 84
	assert.ok(got.includes("####----"), got);
	assert.ok(got.includes(c(84, "--------")), got);
	assert.equal(usageBarColor(50, [{ pct: 50 }]), 203);
	assert.equal(usageBarColor(49, [{ pct: 50 }]), 84);
});

test("should let a per-bar config colour beat thresholds and theme", async () => {
	// given a 256-number colour for h5 and a theme-var for week
	const { bar, c, statusMeterLine, state, defaultConfig } = await load();
	const bars = { ...defaultConfig().bars, colors: { h5: 214, week: "#ff0000" } };
	state.energy = 50;
	// when rendering
	const got = statusMeterLine(bars, {});
	// then h5 uses 214 and week uses red 196, not threshold colours
	assert.ok(got.includes(c(214, bar(0, 6))), got);
	assert.ok(got.includes(c(196, bar(0, 6))), got);
});

test("should resolve theme-var colours through the theme source", async () => {
	// given h5 coloured by the theme accent var
	const { statusMeterLine, state, defaultConfig } = await load();
	const bars = { ...defaultConfig().bars, colors: { h5: "accent" } };
	const theme = { vars: { accent: "okhsl(144.47 100.00% 84.70%)" }, colors: { accent: "accent" } };
	state.energy = 50;
	// when rendering in 256 mode
	const got = statusMeterLine(bars, theme);
	// then the bar is wrapped in the converted accent 256 colour
	assert.ok(got.includes("\x1b[38;5;195m"), got);
});

test("should use custom bar glyphs in bar()", async () => {
	// given custom glyphs
	const { bar } = await load();
	// when rendering
	assert.equal(bar(50, 4, { filled: "#", empty: "-" }), "##--");
	assert.equal(bar(150, 4), "▓▓▓▓");
	assert.equal(bar(-10, 4), "░░░░");
});
