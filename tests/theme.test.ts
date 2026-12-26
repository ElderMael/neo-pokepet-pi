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
