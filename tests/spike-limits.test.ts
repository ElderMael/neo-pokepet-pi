import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveConfig } from "../extensions/config.ts";
import { hasLimits, statusMeterLines } from "../extensions/render.ts";

describe("SPIKE bars.enabled auto-detection", () => {
	test("hasLimits: OAuth anthropic/openai-codex only", () => {
		assert.equal(hasLimits({ provider: "anthropic" }, true), true);
		assert.equal(hasLimits({ provider: "openai-codex" }, true), true);
		assert.equal(hasLimits({ provider: "anthropic" }, false), false);
		assert.equal(hasLimits({ provider: "openai" }, true), false);
		assert.equal(hasLimits(undefined, true), false);
	});

	test("config: enabled defaults auto, accepts true/false, rejects junk", () => {
		assert.equal(resolveConfig({}).bars.enabled, "auto");
		assert.equal(resolveConfig({ bars: { enabled: false } }).bars.enabled, false);
		assert.equal(resolveConfig({ bars: { enabled: "yes" } }).bars.enabled, "auto");
	});

	test("showLimits=false hides 5h/wk, keeps energy", () => {
		const lines = statusMeterLines(undefined, undefined, [], undefined, false).join("\n");
		assert.match(lines, /♥/); // energy segment
		assert.doesNotMatch(lines, /5h|wk/);
		const shown = statusMeterLines(undefined, undefined, [], undefined, true).join("\n");
		assert.match(shown, /5h/);
	});
});
