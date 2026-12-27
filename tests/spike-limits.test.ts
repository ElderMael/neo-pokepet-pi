import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { resolveConfig } from "../extensions/config.ts";
import { pollLimits, resetLimits } from "../extensions/limits.ts";
import { hasLimits, statusMeterLines } from "../extensions/render.ts";
import { state } from "../extensions/state.ts";

function fakeFetch(payload: unknown) {
	return (async () => new Response(JSON.stringify(payload), { status: 200 })) as typeof fetch;
}

async function pollAnthropic(payload: unknown): Promise<void> {
	resetLimits();
	const now = Date.now();
	await pollLimits(
		{ provider: "anthropic" },
		{ getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test-token" }) },
		{ now: () => now, fetchImpl: fakeFetch(payload), force: true },
	);
}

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

	test("should use polled h5/week % instead of local caps", async () => {
		// given: polled 42%/7% (local caps would give 0% with no tokens)
		state.cap5h = 10_000_000;
		state.capWeek = 50_000_000;
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, true).join("\n");
		// then: polled % are shown for both windows
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk.*7%/);
	});

	test("should show the new polled % after a repoll", async () => {
		// given: a first poll at 42%, then a repoll at 88%
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		await pollAnthropic({ five_hour: { utilization: 88 }, seven_day: { utilization: 7 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, true).join("\n");
		// then: 88% replaces 42%
		assert.match(lines, /5h.*88%/);
		assert.doesNotMatch(lines, /42%/);
	});

	test("should fall back locally for a window with no polled %", async () => {
		// given: only h5 polled; week has no polled value
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, true).join("\n");
		// then: h5 is polled and wk still renders (local fallback, L4 hides later)
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk/);
		assert.doesNotMatch(lines, /wk.*7%/);
	});

	test("should use polled % for custom h5/week bars", async () => {
		// given: polled 42%/7% and custom bars for both sources
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		// when: rendering custom h5 and week bars
		const rows = statusMeterLines(undefined, undefined, [
			{ id: "x5", label: "X5", source: "h5", cells: 6 },
			{ id: "xw", label: "XW", source: "week", cells: 6 },
		]);
		// then: both custom bars show the polled %, not local 0%
		assert.match(rows.join("\n"), /X5.*42%/);
		assert.match(rows.join("\n"), /XW.*7%/);
	});

	test("showLimits=false hides 5h/wk, keeps energy", () => {
		const lines = statusMeterLines(undefined, undefined, [], undefined, false).join("\n");
		assert.match(lines, /♥/); // energy segment
		assert.doesNotMatch(lines, /5h|wk/);
		const shown = statusMeterLines(undefined, undefined, [], undefined, true).join("\n");
		assert.match(shown, /5h/);
	});

	afterEach(() => resetLimits());
});
