import "./helpers/home.ts";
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
	const expected = `${c(203, "\u2665")}${c(84, bar(50, 4))} ${dim("50")}  ${dim("5h")} ${c(84, bar(0, 6))} ${dim("0%")}  ${dim("wk")} ${c(84, bar(0, 6))} ${dim("0%")}`;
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
	assert.equal(usageBarColor(50, [{ pct: 50 }]), 214);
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

test("should use the gray ramp with divisor 10 and system 0-15 colours", async () => {
	// given gray and system-colour RGB values
	const { rgbTo256 } = await load();
	// when converting
	assert.equal(rgbTo256({ r: 128, g: 128, b: 128 }), 244);
	assert.equal(rgbTo256({ r: 18, g: 18, b: 18 }), 233);
	assert.equal(rgbTo256({ r: 8, g: 8, b: 8 }), 232);
	assert.equal(rgbTo256({ r: 238, g: 238, b: 238 }), 255);
	assert.equal(rgbTo256({ r: 205, g: 0, b: 0 }), 1);
	assert.equal(rgbTo256({ r: 0, g: 0, b: 238 }), 4);
	assert.equal(rgbTo256({ r: 229, g: 229, b: 229 }), 7);
	assert.equal(rgbTo256({ r: 127, g: 127, b: 127 }), 8);
	assert.equal(rgbTo256({ r: 250, g: 250, b: 250 }), 15);
	assert.equal(rgbTo256({ r: 0, g: 0, b: 0 }), 0);
});

test("should clamp colour primitives", async () => {
	// given out-of-range and non-finite primitives
	const { c, fg256Prefix, fgTruecolorPrefix, rgbTo256 } = await load();
	// when clamping
	assert.equal(fgTruecolorPrefix({ r: 300, g: -1, b: 128.6 }), "\x1b[38;2;255;0;129m");
	assert.equal(fg256Prefix(999), "\x1b[38;5;255m");
	assert.equal(c(-1, "x"), "\x1b[38;5;0mx\x1b[0m");
	assert.equal(rgbTo256({ r: 300, g: -5, b: Number.NaN }), 196);
});

test("should cap bar cells to 1-48 and strip control chars from glyphs", async () => {
	// given oversized, zero and control-char inputs
	const { bar } = await load();
	// when rendering
	assert.equal(bar(50, 100).length, 48);
	assert.equal(bar(50, 0), "▓");
	assert.equal(bar(50, Number.NaN).length, 4);
	assert.equal(bar(Number.NaN, 4), "░░░░");
	assert.equal(bar(50, 4, { filled: "\x1b#", empty: "\x00-" }), "##--");
	assert.equal(bar(50, 4, { filled: "\x1b", empty: "\x7f" }), "▓▓░░");
});

test("should default every bar colour to accent and fall back when unresolvable", async () => {
	// given defaults and a theme whose accent resolves
	const { c, dim, bar, statusMeterLine, state, defaultConfig } = await load();
	const { resolveConfig } = await import("../extensions/config.ts");
	state.energy = 50;
	assert.deepEqual(defaultConfig().bars.colors, { energy: "accent", h5: "accent", week: "accent" });
	assert.deepEqual(resolveConfig({ bars: { glyphs: { filled: "\x1b#", empty: "\x00-" } } }).bars.glyphs, {
		filled: "#",
		empty: "-",
	});
	const theme = { vars: { accent: "okhsl(144.47 100.00% 84.70%)" }, colors: { accent: "accent" } };
	// when rendering with the live theme, then with an unresolvable colour
	const recoloured = statusMeterLine(defaultConfig().bars, theme);
	assert.ok(recoloured.includes("\x1b[38;5;195m"), recoloured);
	assert.ok(!recoloured.includes(dim(bar(50, 4))), recoloured); // energy now themedBar, not dim
	const fallback = statusMeterLine(
		{ ...defaultConfig().bars, colors: { energy: "missing", h5: "missing", week: "missing" } },
		{},
	);
	assert.ok(fallback.includes(c(84, bar(50, 4))), fallback);
	assert.ok(fallback.includes(c(84, bar(0, 6))), fallback);
});

test("should append golden surge cells past 100", async () => {
	// given surge energy 120 on a 4-cell energy bar
	const { c, dim, statusMeterLine, state, defaultConfig } = await load();
	state.energy = 120;
	state.cap5h = 10_000_000;
	state.capWeek = 50_000_000;
	// when rendering, then the full bar stays surge-free at 100
	const got = statusMeterLine(defaultConfig().bars, {});
	assert.ok(got.includes(c(220, "▓")), got); // 1 golden surge cell
	assert.ok(got.includes(dim("120")), got);
	state.energy = 100;
	assert.ok(!statusMeterLine(defaultConfig().bars, {}).includes(c(220, "▓")));
});

test("should map middle thresholds to 226 and a single threshold to 214", async () => {
	// given two and three thresholds, unsorted and duplicated
	const { usageBarColor } = await load();
	// when checking bands
	assert.equal(usageBarColor(49, [{ pct: 50 }]), 84);
	assert.equal(usageBarColor(50, [{ pct: 50 }]), 214);
	assert.equal(usageBarColor(69, [{ pct: 50 }, { pct: 70 }, { pct: 90 }]), 214);
	assert.equal(usageBarColor(70, [{ pct: 50 }, { pct: 70 }, { pct: 90 }]), 226);
	assert.equal(usageBarColor(89, [{ pct: 50 }, { pct: 70 }, { pct: 90 }]), 226);
	assert.equal(usageBarColor(90, [{ pct: 50 }, { pct: 70 }, { pct: 90 }]), 203);
	assert.equal(usageBarColor(89, [{ pct: 90 }, { pct: 70 }, { pct: 70 }]), 214);
});

test("should export themedBar as a standalone primitive", async () => {
	// given a resolvable and an unresolvable colour
	const { themedBar, c } = await load();
	const theme = { vars: { accent: "okhsl(144.47 100.00% 84.70%)" }, colors: { accent: "accent" } };
	// when rendering through the primitive
	assert.ok(
		themedBar(50, 4, { filled: "#", empty: "-" }, "accent", theme, [{ pct: 70 }]).includes("\x1b[38;5;195m##--"),
	);
	assert.equal(themedBar(50, 4, { filled: "#", empty: "-" }, "missing", theme, [{ pct: 50 }]), c(214, "##--"));
	assert.equal(themedBar(50, 4, { filled: "#", empty: "-" }, undefined, theme, [{ pct: 50 }]), c(214, "##--"));
});

test("should include live-theme mtime and colour env in the cheap signature", async () => {
	// given the render source
	const { readFileSync } = await import("node:fs");
	const { fileURLToPath } = await import("node:url");
	const source = readFileSync(fileURLToPath(new URL("../extensions/render.ts", import.meta.url)), "utf8");
	// when inspecting the cheap signature
	assert.match(source, /process\.env\.COLORTERM/);
	assert.match(source, /process\.env\.TERM/);
	assert.match(source, /process\.env\.NO_COLOR/);
	assert.match(source, /resolveLiveTheme\(barsConfig\.theme\)/);
	assert.match(source, /liveThemeStat/);
});

test("should use custom bar glyphs in bar()", async () => {
	// given custom glyphs
	const { bar } = await load();
	// when rendering
	assert.equal(bar(50, 4, { filled: "#", empty: "-" }), "##--");
	assert.equal(bar(150, 4), "▓▓▓▓");
	assert.equal(bar(-10, 4), "░░░░");
});
