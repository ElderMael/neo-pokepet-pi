import "./helpers/home.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { resolveConfig } from "../extensions/config.ts";
import { getLimits, getResolvedLimits, POLL_INTERVAL_MS, pollLimits, resetLimits } from "../extensions/limits.ts";
import { hasLimits, statusMeterLines, windowVisibility } from "../extensions/render.ts";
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

async function pollStaleAnthropic(payload: unknown): Promise<void> {
	// Poll with `now` in the past so getLimits() is stale but last-good remains.
	resetLimits();
	await pollLimits(
		{ provider: "anthropic" },
		{ getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test-token" }) },
		{ now: () => Date.now() - POLL_INTERVAL_MS - 1, fetchImpl: fakeFetch(payload), force: true },
	);
}

async function pollCodex(payload: unknown): Promise<void> {
	resetLimits();
	const now = Date.now();
	await pollLimits(
		{ provider: "openai-codex" },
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
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: polled % are shown for both windows
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk.*7%/);
	});

	test("should show the new polled % after a repoll", async () => {
		// given: a first poll at 42%, then a repoll at 88%
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 88 }, seven_day: { utilization: 7 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: 88% replaces 42%
		assert.match(lines, /5h.*88%/);
		assert.doesNotMatch(lines, /42%/);
	});

	test("should fall back locally for a window with no polled %", async () => {
		// given: only h5 polled; week has no polled value
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: rendering the meter
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: h5 is polled and wk still renders (local fallback, L4 hides later)
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk/);
		assert.doesNotMatch(lines, /wk.*7%/);
	});

	test("should use polled % for custom h5/week bars", async () => {
		// given: polled 42%/7% and custom bars for both sources
		// biome-ignore lint/style/useNamingConvention: API field names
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
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: false, week: false }).join("\n");
		assert.match(lines, /♥/); // energy segment
		assert.doesNotMatch(lines, /5h|wk/);
		const shown = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		assert.match(shown, /5h/);
	});

	test("should hide only wk when auto polled data has h5 but no week", async () => {
		// given: Anthropic polled data for h5 only
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: deciding visibility in auto for a limits provider
		const visibility = windowVisibility("auto", true, getLimits());
		// then: h5 shows, wk hides, and the meter keeps energy + 5h only
		assert.deepEqual(visibility, { h5: true, week: false });
		const lines = statusMeterLines(undefined, undefined, [], undefined, visibility).join("\n");
		assert.match(lines, /♥/);
		assert.match(lines, /5h.*42%/);
		assert.doesNotMatch(lines, /wk/);
	});

	test("should hide only 5h when auto polled data has week but no h5", async () => {
		// given: Codex polled data for the weekly window only
		await pollCodex({
			// biome-ignore lint/style/useNamingConvention: API field names
			rate_limit: { secondary_window: { used_percent: 7, limit_window_seconds: 604800 } },
		});
		// when: deciding visibility in auto for a limits provider
		const visibility = windowVisibility("auto", true, getLimits());
		// then: week shows, h5 hides, and the meter keeps energy + wk only
		assert.deepEqual(visibility, { h5: false, week: true });
		const lines = statusMeterLines(undefined, undefined, [], undefined, visibility).join("\n");
		assert.match(lines, /♥/);
		assert.match(lines, /wk.*7%/);
		assert.doesNotMatch(lines, /5h/);
	});

	test("should hide both windows in auto when no polled or last-good data exists", () => {
		// given: no polled or last-good data at all (L5: auto has no heuristic)
		// when: deciding visibility in auto with and without limits
		const withLimits = windowVisibility("auto", true, {});
		const withoutLimits = windowVisibility("auto", false, {});
		// then: both windows hide, energy only
		assert.deepEqual(withLimits, { h5: false, week: false });
		assert.deepEqual(withoutLimits, { h5: false, week: false });
	});

	test("should show both windows when enabled is true and hide both when false", async () => {
		// given: polled data for h5 only
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: deciding visibility outside auto
		const forced = windowVisibility(true, false, getLimits());
		const hidden = windowVisibility(false, true, getLimits());
		// then: true shows both, false hides both regardless of polled data
		assert.deepEqual(forced, { h5: true, week: true });
		assert.deepEqual(hidden, { h5: false, week: false });
	});

	test("should hide appended h5/week custom bars per window", async () => {
		// given: polled h5 only and appended custom bars for both sources
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: rendering with wk hidden
		const rows = statusMeterLines(
			undefined,
			undefined,
			[
				{ id: "x5", label: "X5", source: "h5", cells: 6 },
				{ id: "xw", label: "XW", source: "week", cells: 6 },
			],
			undefined,
			{ h5: true, week: false },
		);
		// then: only the h5 custom bar renders
		assert.match(rows.join("\n"), /X5.*42%/);
		assert.doesNotMatch(rows.join("\n"), /XW/);
	});

	test("should keep a replace-by-id week bar when week is hidden", async () => {
		// given: polled h5 only and a custom bar replacing the built-in week slot
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 } });
		// when: rendering with wk hidden
		const rows = statusMeterLines(
			undefined,
			undefined,
			[{ id: "week", label: "WEEK", source: "week", cells: 6 }],
			undefined,
			{ h5: true, week: false },
		);
		// then: replace-by-id still wins over per-window hiding
		assert.match(rows.join("\n"), /WEEK/);
	});

	test("should keep the old % in the meter after a failed poll", async () => {
		// given: a successful 42%/7% poll, then a 401 poll past the interval
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		await pollLimits(
			{ provider: "anthropic" },
			{ getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test-token" }) },
			{
				now: () => Date.now() + POLL_INTERVAL_MS + 1,
				fetchImpl: (async () => new Response("{}", { status: 401 })) as typeof fetch,
				force: true,
			},
		);
		// when: rendering with both windows shown
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: last-good % hold, not local 0%
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk.*7%/);
	});

	test("should use stale last-good % in the meter when polled data is stale", async () => {
		// given: a poll fetched just past the TTL, so getLimits() is empty
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollStaleAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		assert.deepEqual(getLimits(), {});
		// when: rendering with both windows shown
		const lines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: last-good % are used
		assert.match(lines, /5h.*42%/);
		assert.match(lines, /wk.*7%/);
	});

	test("should hide in auto but heal with the heuristic when true, after failure before any success", async () => {
		// given: a failed poll and no last-good
		resetLimits();
		await pollLimits(
			{ provider: "anthropic" },
			{ getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test-token" }) },
			{
				now: () => Date.now(),
				fetchImpl: (async () => new Response("{}", { status: 401 })) as typeof fetch,
				force: true,
			},
		);
		// when: deciding visibility in auto, then rendering forced true
		const autoVisibility = windowVisibility("auto", true, getResolvedLimits());
		const autoLines = statusMeterLines(undefined, undefined, [], undefined, autoVisibility).join("\n");
		const forcedLines = statusMeterLines(undefined, undefined, [], undefined, { h5: true, week: true }).join("\n");
		// then: auto hides both (energy only); true shows local heuristic %
		assert.deepEqual(autoVisibility, { h5: false, week: false });
		assert.match(autoLines, /♥/);
		assert.doesNotMatch(autoLines, /5h|wk/);
		assert.match(forcedLines, /5h.*\d+%/);
		assert.match(forcedLines, /wk.*\d+%/);
	});

	test("should not warn on a failed poll", async () => {
		// given: a successful poll, then a failed poll
		// biome-ignore lint/style/useNamingConvention: API field names
		await pollAnthropic({ five_hour: { utilization: 42 }, seven_day: { utilization: 7 } });
		await pollLimits(
			{ provider: "anthropic" },
			{ getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test-token" }) },
			{
				now: () => Date.now() + POLL_INTERVAL_MS + 1,
				fetchImpl: (async () => new Response("{}", { status: 500 })) as typeof fetch,
				force: true,
			},
		);
		// when: rendering with a warn spy
		const warnings: string[] = [];
		const lines = statusMeterLines(undefined, undefined, [], (m) => warnings.push(m), { h5: true, week: true }).join(
			"\n",
		);
		// then: no warning and last-good % hold
		assert.deepEqual(warnings, []);
		assert.match(lines, /5h.*42%/);
	});

	afterEach(() => resetLimits());
});
