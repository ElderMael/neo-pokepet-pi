import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	ANTHROPIC_USAGE_URL,
	CODEX_USAGE_URL,
	FETCH_TIMEOUT_MS,
	getLastGood,
	getLimits,
	getResolvedLimits,
	type LimitsRegistry,
	POLL_INTERVAL_MS,
	type PollDeps,
	parseAnthropic,
	parseCodex,
	pollLimits,
	resetLimits,
	resolveWindowPct,
	startLimitsPolling,
	stopLimitsPolling,
} from "../extensions/limits.ts";

const anthropicFixture = JSON.parse(
	readFileSync(fileURLToPath(new URL("./fixtures/limits/anthropic.json", import.meta.url)), "utf8"),
);
const codexFixture = JSON.parse(
	readFileSync(fileURLToPath(new URL("./fixtures/limits/codex.json", import.meta.url)), "utf8"),
);

function jwt(accountId: string): string {
	const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
	// biome-ignore lint/style/useNamingConvention: external provider payload keys
	return `${encode({ alg: "none" })}.${encode({ "https://api.openai.com/auth": { chatgpt_account_id: accountId } })}.sig`;
}

function registry(apiKey: string | undefined = "test-token", ok = true): LimitsRegistry {
	return {
		getApiKeyAndHeaders: async () => (ok ? { ok: true, apiKey } : { ok: false, error: "no auth" }),
	};
}

function fakeFetch(payload: unknown, calls: { url: string; headers: Record<string, string> }[] = [], status = 200) {
	return (async (url: string, init?: RequestInit) => {
		calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
		return new Response(JSON.stringify(payload), { status });
	}) as typeof fetch;
}

function deps(now: () => number, fetchImpl?: typeof fetch, extra: PollDeps = {}): PollDeps {
	return { now, fetchImpl, ...extra };
}

describe("L2 limits parsing", () => {
	test("should parse Anthropic fixture to h5 42 and week 7", () => {
		// given: the L1 Anthropic fixture
		// when: parseAnthropic is called
		const parsed = parseAnthropic(anthropicFixture);
		// then: both windows are used % values
		assert.deepEqual(parsed, { h5: { pct: 42 }, week: { pct: 7 } });
	});

	test("should parse Codex fixture by window seconds to h5 42 and week 7", () => {
		// given: the L1 Codex fixture (primary 18000s, secondary 604800s)
		// when: parseCodex is called
		const parsed = parseCodex(codexFixture);
		// then: windows map by limit_window_seconds, not position alone
		assert.deepEqual(parsed, { h5: { pct: 42 }, week: { pct: 7 } });
	});

	test("should clamp % to 0-100 and treat non-finite or missing fields as absent", () => {
		// given: over-100, negative, non-finite and missing windows
		const parsed = parseAnthropic({
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			five_hour: { utilization: 150 },
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			seven_day: { utilization: Number.NaN },
		});
		// when/then: h5 clamps, week is absent (not 0)
		assert.deepEqual(parsed, { h5: { pct: 100 } });
		assert.deepEqual(parseAnthropic({}), {});
		// biome-ignore lint/style/useNamingConvention: external provider payload keys
		assert.deepEqual(parseCodex({ rate_limit: null }), {});
		assert.deepEqual(
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			parseCodex({ rate_limit: { primary_window: { used_percent: -5, limit_window_seconds: 18000 } } }),
			{ h5: { pct: 0 } },
		);
	});

	test("should treat a missing window as absent, not 0", () => {
		// given: only the 5h window present
		// when: parseAnthropic is called
		// biome-ignore lint/style/useNamingConvention: external provider payload keys
		const parsed = parseAnthropic({ five_hour: { utilization: 42 } });
		// then: week is undefined
		assert.equal(parsed.week, undefined);
		assert.deepEqual(parsed, { h5: { pct: 42 } });
	});
});

describe("L2 limits polling", () => {
	test("should poll Anthropic via getApiKeyAndHeaders and expose h5/week from getLimits", async () => {
		// given: Anthropic fixture, an OAuth token, and a clock at t0
		resetLimits();
		const now = 1_000_000;
		const calls: { url: string; headers: Record<string, string> }[] = [];
		const fetchImpl = fakeFetch(anthropicFixture, calls);
		// when: pollLimits runs for an anthropic model
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		// then: the oauth/usage endpoint was fetched with Bearer auth and getLimits reads it
		assert.equal(calls[0]?.url, ANTHROPIC_USAGE_URL);
		assert.equal(calls[0]?.headers.Authorization, "Bearer test-token");
		assert.equal(calls[0]?.headers["anthropic-version"], "2023-06-01");
		assert.deepEqual(getLimits(now), { h5: { pct: 42, fetchedAt: now }, week: { pct: 7, fetchedAt: now } });
	});

	test("should poll Codex wham/usage with Bearer token and chatgpt-account-id", async () => {
		// given: Codex fixture and a JWT carrying chatgpt_account_id
		resetLimits();
		const now = 1_000_000;
		const calls: { url: string; headers: Record<string, string> }[] = [];
		const fetchImpl = fakeFetch(codexFixture, calls);
		// when: pollLimits runs for an openai-codex model
		await pollLimits(
			{ provider: "openai-codex" },
			registry(jwt("acct-123")),
			deps(() => now, fetchImpl),
		);
		// then: wham/usage was fetched with the account id decoded from the JWT
		assert.equal(calls[0]?.url, CODEX_USAGE_URL);
		assert.equal(calls[0]?.headers.Authorization, `Bearer ${jwt("acct-123")}`);
		assert.equal(calls[0]?.headers["chatgpt-account-id"], "acct-123");
		assert.deepEqual(getLimits(now), { h5: { pct: 42, fetchedAt: now }, week: { pct: 7, fetchedAt: now } });
	});

	test("should reuse cache within the 5m interval and refetch after it", async () => {
		// given: a successful poll at t0
		resetLimits();
		let now = 1_000_000;
		let fetchCount = 0;
		const fetchImpl = (async () => {
			fetchCount++;
			return new Response(JSON.stringify(anthropicFixture), { status: 200 });
		}) as typeof fetch;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		// when: poll again 1 minute later, then after the interval
		now += 60_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		now += POLL_INTERVAL_MS;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		// then: only the post-interval poll fetched
		assert.equal(fetchCount, 2);
	});

	test("should dedupe concurrent polls for one provider", async () => {
		// given: a fetch that resolves only after both polls start
		resetLimits();
		const now = 1_000_000;
		let fetchCount = 0;
		let release: (() => void) | undefined;
		const fetchImpl = (async () => {
			fetchCount++;
			await new Promise<void>((resolve) => (release = resolve));
			return new Response(JSON.stringify(anthropicFixture), { status: 200 });
		}) as typeof fetch;
		// when: two polls run concurrently
		const first = pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		const second = pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fetchImpl),
		);
		await new Promise((r) => setTimeout(r, 0)); // let fetchImpl register release
		release?.();
		const [a, b] = await Promise.all([first, second]);
		// then: one fetch, both callers see the same result
		assert.equal(fetchCount, 1);
		assert.deepEqual(a, b);
		assert.equal(a.h5?.pct, 42);
	});

	test("should keep last-good on failure and never overwrite good data with bad payloads", async () => {
		// given: a successful poll, then a 401 and a bad payload
		resetLimits();
		let now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		now += POLL_INTERVAL_MS + 1;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture, [], 401)),
		);
		// when: a bad payload (non-finite h5) is polled after the interval
		now += POLL_INTERVAL_MS + 1;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			deps(() => now, fakeFetch({ five_hour: { utilization: "42" }, seven_day: { utilization: 7 } })),
		);
		// then: h5 last-good still holds the original value; the valid week
		// window in the bad payload advances per-window last-good
		assert.deepEqual(getLastGood(), { h5: { pct: 42, fetchedAt: 1_000_000 }, week: { pct: 7, fetchedAt: now } });
		assert.deepEqual(getLimits(now), { week: { pct: 7, fetchedAt: now } });
	});

	test("should not fetch for non-limit providers or missing models", async () => {
		// given: a counting fetch
		resetLimits();
		let fetchCount = 0;
		const fetchImpl = (async () => {
			fetchCount++;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		// when: poll with openai and with no model
		await pollLimits(
			{ provider: "openai" },
			registry(),
			deps(() => 1_000_000, fetchImpl),
		);
		await pollLimits(
			undefined,
			registry(),
			deps(() => 1_000_000, fetchImpl),
		);
		// then: no fetch happened
		assert.equal(fetchCount, 0);
	});

	test("should poll immediately on start and stop on stopLimitsPolling", async () => {
		// given: startLimitsPolling with a 10ms interval (test override)
		resetLimits();
		let fetchCount = 0;
		const fetchImpl = (async () => {
			fetchCount++;
			return new Response(JSON.stringify(anthropicFixture), { status: 200 });
		}) as typeof fetch;
		startLimitsPolling(registry(), () => ({ provider: "anthropic" }), {
			fetchImpl,
			pollIntervalMs: 10,
		});
		// when: the interval ticks, then polling stops
		await new Promise((resolve) => setTimeout(resolve, 35));
		stopLimitsPolling();
		const stoppedAt = fetchCount;
		await new Promise((resolve) => setTimeout(resolve, 25));
		// then: immediate + interval polls ran, none after stop
		assert.ok(stoppedAt >= 2);
		assert.equal(fetchCount, stoppedAt);
	});

	test("should use FETCH_TIMEOUT_MS as the fetch timeout", () => {
		// given: the exported timeout constant
		// when: it is inspected
		// then: it is short relative to the poll interval
		assert.ok(FETCH_TIMEOUT_MS > 0 && FETCH_TIMEOUT_MS < POLL_INTERVAL_MS);
	});
});

describe("L5 resolveWindowPct fallback", () => {
	test("should prefer fresh polled over last-good and heuristic", () => {
		// given: fresh polled 42, last-good 88, heuristic 33, enabled true
		// when: resolving h5
		const pct = resolveWindowPct("h5", {
			enabled: true,
			polled: { h5: { pct: 42, fetchedAt: 1 } },
			lastGood: { h5: { pct: 88, fetchedAt: 1 } },
			heuristic: () => 33,
		});
		// then: the fresh polled % wins
		assert.equal(pct, 42);
	});

	test("should use last-good when polled is stale", async () => {
		// given: a successful poll at t0, then a clock past the TTL
		resetLimits();
		const now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		// when: resolving after the poll interval with no fresh data
		const pct = resolveWindowPct("h5", { enabled: "auto", now: now + POLL_INTERVAL_MS + 1 });
		// then: last-good (any age) supplies the old %
		assert.equal(pct, 42);
		assert.equal(resolveWindowPct("week", { enabled: "auto", now: now + POLL_INTERVAL_MS + 1 }), 7);
	});

	test("should keep last-good after a failed poll", async () => {
		// given: a successful poll, then a 401 poll past the interval
		resetLimits();
		let now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		now += POLL_INTERVAL_MS + 1;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture, [], 401)),
		);
		// when: resolving in auto
		const pct = resolveWindowPct("h5", { enabled: "auto", now });
		// then: the old % survives the failure
		assert.equal(pct, 42);
		assert.deepEqual(getResolvedLimits(now), {
			h5: { pct: 42, fetchedAt: 1_000_000 },
			week: { pct: 7, fetchedAt: 1_000_000 },
		});
	});

	test("should be absent in auto when failure precedes any success", async () => {
		// given: only a failed poll (401), no last-good
		resetLimits();
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => 1_000_000, fakeFetch(anthropicFixture, [], 401)),
		);
		// when: resolving in auto
		const pct = resolveWindowPct("h5", { enabled: "auto", now: 1_000_000 });
		// then: absent, not 0 and not heuristic
		assert.equal(pct, undefined);
	});

	test("should use the heuristic only when enabled is true", () => {
		// given: no polled and no last-good data, heuristic 33
		const heuristic = () => 33;
		// when: resolving under each mode
		const forced = resolveWindowPct("h5", { enabled: true, polled: {}, lastGood: {}, heuristic });
		const auto = resolveWindowPct("h5", { enabled: "auto", polled: {}, lastGood: {}, heuristic });
		const off = resolveWindowPct("h5", { enabled: false, polled: {}, lastGood: {}, heuristic });
		// then: only `true` falls through to the heuristic
		assert.equal(forced, 33);
		assert.equal(auto, undefined);
		assert.equal(off, undefined);
	});

	test("should prefer last-good over the heuristic", () => {
		// given: last-good 42 and heuristic 33, enabled true
		// when: resolving h5
		const pct = resolveWindowPct("h5", {
			enabled: true,
			polled: {},
			lastGood: { h5: { pct: 42, fetchedAt: 1 } },
			heuristic: () => 33,
		});
		// then: last-good wins
		assert.equal(pct, 42);
	});

	test("should reset last-good when polling starts", async () => {
		// given: a successful poll leaving last-good data
		resetLimits();
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => 1_000_000, fakeFetch(anthropicFixture)),
		);
		assert.deepEqual(getLastGood().h5, { pct: 42, fetchedAt: 1_000_000 });
		// when: polling starts (session_start)
		startLimitsPolling(registry(), () => ({ provider: "anthropic" }), {
			fetchImpl: fakeFetch(anthropicFixture, [], 401),
			pollIntervalMs: 60_000,
		});
		// then: last-good is cleared before the first poll lands
		assert.deepEqual(getLastGood(), {});
		stopLimitsPolling();
	});
});

describe("L-review fixes: per-window, per-provider, generation", () => {
	function deferredFetch(payload: unknown) {
		let release: (() => void) | undefined;
		const fetchImpl = (async () => {
			await new Promise<void>((resolve) => (release = resolve));
			return new Response(JSON.stringify(payload), { status: 200 });
		}) as typeof fetch;
		return { fetchImpl, release: () => release?.() };
	}

	test("should populate last-good from a single-window poll", async () => {
		// given: an h5-only Anthropic payload
		resetLimits();
		const now = 1_000_000;
		// when: polling it
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			deps(() => now, fakeFetch({ five_hour: { utilization: 42 } })),
		);
		// then: last-good holds h5 only, and survives past the TTL
		assert.deepEqual(getLastGood(), { h5: { pct: 42, fetchedAt: now } });
		assert.deepEqual(getResolvedLimits(now + POLL_INTERVAL_MS + 1), { h5: { pct: 42, fetchedAt: now } });
	});

	test("should advance last-good per window on a partial poll", async () => {
		// given: a complete poll, then an h5-only poll at 88%
		resetLimits();
		const now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		// when: an h5-only poll lands after the interval
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			deps(() => now + POLL_INTERVAL_MS + 1, fakeFetch({ five_hour: { utilization: 88 } }), { force: true }),
		);
		// then: h5 last-good is 88, week last-good stays 7
		assert.deepEqual(getLastGood(), {
			h5: { pct: 88, fetchedAt: now + POLL_INTERVAL_MS + 1 },
			week: { pct: 7, fetchedAt: now },
		});
	});

	test("should not leak the previous provider windows after a provider switch", async () => {
		// given: an Anthropic complete poll
		resetLimits();
		const now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		// when: a Codex weekly-only poll lands
		await pollLimits(
			{ provider: "openai-codex" },
			registry(),
			deps(
				() => now,
				fakeFetch({
					// biome-ignore lint/style/useNamingConvention: external provider payload keys
					rate_limit: {
						// biome-ignore lint/style/useNamingConvention: external provider payload keys
						secondary_window: { used_percent: 7, limit_window_seconds: 604800 },
					},
				}),
				{ force: true },
			),
		);
		// then: only the Codex week is visible, not Anthropic h5
		assert.deepEqual(getLimits(now), { week: { pct: 7, fetchedAt: now } });
		assert.deepEqual(getLastGood(), { week: { pct: 7, fetchedAt: now } });
	});

	test("should ignore an in-flight fetch that lands after resetLimits", async () => {
		// given: a deferred Anthropic fetch
		resetLimits();
		const { fetchImpl, release } = deferredFetch(anthropicFixture);
		const pending = pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => 1_000_000, fetchImpl),
		);
		await new Promise((resolve) => setTimeout(resolve, 0)); // let fetchImpl register release
		// when: reset happens, then the fetch lands
		resetLimits();
		release();
		await pending;
		// then: cache and last-good stay empty
		assert.deepEqual(getLimits(1_000_000), {});
		assert.deepEqual(getLastGood(), {});
	});

	test("should ignore an in-flight fetch that lands after stopLimitsPolling", async () => {
		// given: a deferred fetch started via startLimitsPolling
		resetLimits();
		const { fetchImpl, release } = deferredFetch(anthropicFixture);
		startLimitsPolling(registry(), () => ({ provider: "anthropic" }), { fetchImpl, pollIntervalMs: 60_000 });
		await new Promise((resolve) => setTimeout(resolve, 0)); // let fetchImpl register release
		// when: polling stops, then the fetch lands
		stopLimitsPolling();
		release();
		await new Promise((resolve) => setTimeout(resolve, 10));
		// then: cache and last-good stay empty
		assert.deepEqual(getLimits(1_000_000), {});
		assert.deepEqual(getLastGood(), {});
	});

	test("should clear cache and last-good synchronously on startLimitsPolling", async () => {
		// given: a successful poll leaving cache and last-good
		resetLimits();
		const now = 1_000_000;
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => now, fakeFetch(anthropicFixture)),
		);
		// when: startLimitsPolling runs
		startLimitsPolling(registry(), () => ({ provider: "anthropic" }), {
			fetchImpl: fakeFetch(anthropicFixture, [], 401),
			pollIntervalMs: 60_000,
		});
		// then: both are cleared before the first poll lands
		assert.deepEqual(getLimits(now), {});
		assert.deepEqual(getLastGood(), {});
		stopLimitsPolling();
	});

	test("should prefer apiKey over a stale Authorization header", async () => {
		// given: auth with both a new apiKey and a stale Bearer header
		resetLimits();
		const calls: { url: string; headers: Record<string, string> }[] = [];
		const reg: LimitsRegistry = {
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "new-token", headers: { Authorization: "Bearer stale" } }),
		};
		// when: polling
		await pollLimits(
			{ provider: "anthropic" },
			reg,
			deps(() => 1_000_000, fakeFetch(anthropicFixture, calls)),
		);
		// then: Authorization carries the new key
		assert.equal(calls[0]?.headers.Authorization, "Bearer new-token");
	});

	test("should discard an oversized response body", async () => {
		// given: a payload padded beyond 64 KiB
		resetLimits();
		// biome-ignore lint/style/useNamingConvention: external provider payload keys
		const padded = { five_hour: { utilization: 42 }, padding: "x".repeat(70_000) };
		// when: polling it
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => 1_000_000, fakeFetch(padded)),
		);
		// then: nothing is cached
		assert.deepEqual(getLimits(1_000_000), {});
		assert.deepEqual(getLastGood(), {});
	});

	test("should request with redirect error", async () => {
		// given: a fetch capturing init
		resetLimits();
		let initSeen: RequestInit | undefined;
		const fetchImpl = (async (_url: string, init?: RequestInit) => {
			initSeen = init;
			return new Response(JSON.stringify(anthropicFixture), { status: 200 });
		}) as typeof fetch;
		// when: polling
		await pollLimits(
			{ provider: "anthropic" },
			registry(),
			deps(() => 1_000_000, fetchImpl),
		);
		// then: redirects are errors, not followed
		assert.equal(initSeen?.redirect, "error");
	});

	test("should ignore an expired JWT account id", async () => {
		// given: a Codex JWT with a past exp
		resetLimits();
		const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
		const expired = `${encode({ alg: "none" })}.${encode({
			// biome-ignore lint/style/useNamingConvention: external provider payload keys
			"https://api.openai.com/auth": { chatgpt_account_id: "acct-123" },
			exp: 1,
		})}.sig`;
		const calls: { url: string; headers: Record<string, string> }[] = [];
		// when: polling Codex
		await pollLimits(
			{ provider: "openai-codex" },
			registry(expired),
			deps(() => 1_000_000, fakeFetch(codexFixture, calls)),
		);
		// then: no chatgpt-account-id header is sent
		assert.equal(calls[0]?.headers["chatgpt-account-id"], undefined);
	});
});
