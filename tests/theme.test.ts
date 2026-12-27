import "./helpers/home.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const close = (a: number, b: number, tol = 35): boolean => Math.abs(a - b) <= tol;

test("should convert pidotdev OKHSL accents approximately", async () => {
	// given the two real theme accents
	const { okhslToRgb } = await import("../extensions/theme.ts");
	// when converting
	const dark = okhslToRgb(144.47, 100, 84.7);
	const light = okhslToRgb(143.24, 100, 49.42);
	// then both are saturated greens, dark lighter than light
	assert.ok(dark.g > 200 && dark.g > dark.r && dark.g > dark.b - 35, JSON.stringify(dark));
	assert.ok(light.g > 120 && light.g > light.r, JSON.stringify(light));
	assert.ok(dark.g >= light.g && close(dark.r, 0, 210));
});

test("should parse hex and OKHSL colour forms", async () => {
	// given hex and okhsl strings
	const { hexToRgb, parseOkhsl, resolveColor } = await import("../extensions/theme.ts");
	// when resolving
	assert.deepEqual(hexToRgb("#ff0000"), { r: 255, g: 0, b: 0 });
	assert.deepEqual(hexToRgb("#f00"), { r: 255, g: 0, b: 0 });
	assert.equal(hexToRgb("red"), undefined);
	assert.deepEqual(resolveColor("#00ff00"), { r: 0, g: 255, b: 0 });
	assert.deepEqual(resolveColor(196), { r: 255, g: 0, b: 0 });
	assert.deepEqual(resolveColor("256:196"), { r: 255, g: 0, b: 0 });
	assert.deepEqual(resolveColor("196"), { r: 255, g: 0, b: 0 });
	assert.ok(parseOkhsl("okhsl(0 100% 50%)")!.r > 150);
});

test("should resolve colors aliases through vars", async () => {
	// given a pidotdev-like theme
	const { resolveThemeVar, resolveColor } = await import("../extensions/theme.ts");
	const theme = {
		vars: { accent: "okhsl(144.47 100.00% 84.70%)", red: "okhsl(16.09 100.00% 60.07%)" },
		colors: { accent: "accent", border: "accent", error: "red" },
	};
	// when resolving aliases
	assert.equal(resolveThemeVar(theme, "border"), "okhsl(144.47 100.00% 84.70%)");
	assert.equal(resolveThemeVar(theme, "error"), "okhsl(16.09 100.00% 60.07%)");
	assert.equal(resolveThemeVar(theme, "missing"), undefined);
	assert.ok(resolveColor("border", theme)!.g > 200);
});

test("should pick truecolor only when the terminal advertises it", async () => {
	// given truecolor and 256-only environments
	const { colorMode, supportsTruecolor } = await import("../extensions/theme.ts");
	// when checking
	// biome-ignore lint/style/useNamingConvention: env var names
	assert.equal(supportsTruecolor({ COLORTERM: "truecolor" }), true);
	// biome-ignore lint/style/useNamingConvention: env var names
	assert.equal(supportsTruecolor({ COLORTERM: "24bit" }), true);
	// biome-ignore lint/style/useNamingConvention: env var names
	assert.equal(supportsTruecolor({ TERM: "xterm-256color" }), false);
	// biome-ignore lint/style/useNamingConvention: env var names
	assert.equal(colorMode({ TERM: "xterm-256color" }), "256color");
	// biome-ignore lint/style/useNamingConvention: env var names
	assert.equal(colorMode({ COLORTERM: "truecolor" }), "truecolor");
});

test("should validate theme vars and colors, clone on return, and cap file size", async () => {
	// given a theme with non-string, oversized and valid entries
	const dir = mkdtempSync(join(tmpdir(), "neo-theme-valid-"));
	const file = join(dir, "t.json");
	writeFileSync(
		file,
		JSON.stringify({
			name: "t",
			vars: { a: 123, b: "okhsl(0 100% 50%)", c: "x".repeat(600) },
			colors: { d: 42, e: "b" },
		}),
	);
	const { loadThemeFile, clearThemeCache, resolveThemeVar } = await import("../extensions/theme.ts");
	clearThemeCache();
	const first = loadThemeFile(file);
	// when validating and mutating the returned theme
	assert.deepEqual(first?.vars, { b: "okhsl(0 100% 50%)" });
	assert.deepEqual(first?.colors, { e: "b" });
	assert.equal(resolveThemeVar({ vars: { a: 123 as never }, colors: { b: 42 as never, c: "a" } }, "c"), undefined);
	first!.vars!.b = "mutated";
	// then a reload returns an unmutated clone and non-objects fall back
	assert.equal(loadThemeFile(file)?.vars?.b, "okhsl(0 100% 50%)");
	writeFileSync(file, "42");
	assert.equal(loadThemeFile(file), undefined);
	writeFileSync(file, "x".repeat(1024 * 1024 + 1));
	assert.equal(loadThemeFile(file), undefined);
	rmSync(dir, { recursive: true, force: true });
});

test("should clamp indexToRgb and guard non-string colour forms", async () => {
	// given out-of-range indexes and non-string inputs
	const { indexToRgb, hexToRgb, parseOkhsl } = await import("../extensions/theme.ts");
	// when converting
	assert.deepEqual(indexToRgb(300), indexToRgb(255));
	assert.deepEqual(indexToRgb(255), { r: 238, g: 238, b: 238 });
	assert.deepEqual(indexToRgb(-1), { r: 0, g: 0, b: 0 });
	assert.equal(hexToRgb(123 as never), undefined);
	assert.equal(parseOkhsl(123 as never), undefined);
});

test("should resolve the live theme by name and mtime, falling back only to ui.theme", async () => {
	// given two theme files and a mocked ui
	const dir = mkdtempSync(join(tmpdir(), "neo-live-"));
	const cur = join(dir, "cur.json");
	const other = join(dir, "other.json");
	writeFileSync(cur, JSON.stringify({ name: "cur", vars: { a: "okhsl(0 100% 50%)" }, colors: {} }));
	writeFileSync(other, JSON.stringify({ name: "other", vars: { a: "okhsl(120 100% 50%)" }, colors: {} }));
	const { resolveLiveTheme, clearThemeCache } = await import("../extensions/theme.ts");
	const { runtime } = await import("../extensions/runtime.ts");
	clearThemeCache();
	runtime.ctxRef = {
		ui: {
			getTheme: (n: string) =>
				n === "cur"
					? { name: "cur", sourcePath: cur }
					: n === "other"
						? { name: "other", sourcePath: other }
						: undefined,
			getAllThemes: () => [{ name: "other", path: other }],
			theme: { name: undefined, sourcePath: cur },
		},
	} as never;
	// when resolving with no name, then by explicit name, then after a rewrite
	assert.equal(resolveLiveTheme("live")?.vars?.a, "okhsl(0 100% 50%)");
	assert.equal(resolveLiveTheme("other")?.vars?.a, "okhsl(120 100% 50%)");
	writeFileSync(cur, JSON.stringify({ name: "cur", vars: { a: "okhsl(200 100% 50%)" }, colors: {} }));
	utimesSync(cur, new Date(), new Date(Date.now() + 2000));
	assert.equal(resolveLiveTheme("live")?.vars?.a, "okhsl(200 100% 50%)");
	runtime.ctxRef = undefined;
	rmSync(dir, { recursive: true, force: true });
});

test("should load a theme file and cache by mtime", async () => {
	// given a theme file, then rewrite it with a newer mtime
	const dir = mkdtempSync(join(tmpdir(), "neo-theme-"));
	const file = join(dir, "t.json");
	writeFileSync(file, JSON.stringify({ name: "t", vars: { a: "okhsl(0 100% 50%)" }, colors: {} }));
	const { loadThemeFile, clearThemeCache } = await import("../extensions/theme.ts");
	clearThemeCache();
	const first = loadThemeFile(file);
	assert.equal(first?.vars?.a, "okhsl(0 100% 50%)");
	writeFileSync(file, JSON.stringify({ name: "t", vars: { a: "okhsl(120 100% 50%)" }, colors: {} }));
	utimesSync(file, new Date(), new Date(Date.now() + 1000));
	// when reloading
	const second = loadThemeFile(file);
	// then the new content is seen
	assert.equal(second?.vars?.a, "okhsl(120 100% 50%)");
	rmSync(dir, { recursive: true, force: true });
});
