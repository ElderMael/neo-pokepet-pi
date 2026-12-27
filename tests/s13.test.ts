import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isReducedMotion } from "../extensions/colors.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should honour reduced-motion env", () => {
	// given env values
	// when checking
	// then only 1/true enable it
	assert.equal(isReducedMotion(Object.fromEntries([["PI_POKEPET_REDUCED_MOTION", "1"]])), true);
	assert.equal(isReducedMotion(Object.fromEntries([["PI_POKEPET_REDUCED_MOTION", "0"]])), false);
});

test("should configure window via env, skip unchanged redraws and honour reduced motion", () => {
	// given Electron sources
	const main = read("extensions/electron/main.cjs");
	const renderer = read("extensions/electron/renderer.js");
	// when inspecting
	// then config, draw-key skip and reduced-motion are present
	assert.match(main, /PI_POKEPET_WINDOW_WIDTH/);
	assert.match(main, /PI_POKEPET_WINDOW_DISPLAY/);
	assert.match(renderer, /lastDrawKey/);
	assert.match(renderer, /prefers-reduced-motion/);
	assert.match(renderer, /--pet-size/);
});
