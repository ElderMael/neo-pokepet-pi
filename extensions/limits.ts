/**
 * Polled provider limits (L2 core only: fetch + cache, no rendering).
 *
 * Fetches the undocumented Anthropic `oauth/usage` and Codex
 * `wham/usage` endpoints via `ModelRegistry.getApiKeyAndHeaders`
 * (see docs/spikes/limit-polling-endpoints.md). Synchronous readers
 * (`getLimits`/`getLastGood`) never fetch; only `pollLimits` and
 * the polling lifecycle do.
 *
 * Cache and last-good are keyed by provider and, within a provider,
 * per window: a single-window success advances only that window's
 * last-good, and a provider switch never shows the previous
 * provider's windows. A generation counter invalidates in-flight
 * fetches on `resetLimits`/`stopLimitsPolling`/`startLimitsPolling`
 * so a stale fetch cannot resurrect cleared state.
 */

import type { ModelRegistry } from "@earendil-works/pi-coding-agent";

export const POLL_INTERVAL_MS = 300_000;
export const FETCH_TIMEOUT_MS = 5_000;
/** Cap on a usage response body; larger bodies are discarded. */
export const MAX_RESPONSE_BYTES = 64 * 1024;

export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

export type LimitProvider = "anthropic" | "codex";
export type LimitWindow = "h5" | "week";

export interface LimitWindowData {
	/** Used % of the window, clamped to 0–100. */
	pct: number;
	/** Epoch ms when this value was fetched. */
	fetchedAt: number;
}

export type PolledLimits = Partial<Record<LimitWindow, LimitWindowData>>;

export interface ParsedLimits {
	h5?: { pct: number };
	week?: { pct: number };
}

export interface LimitsRegistry {
	getApiKeyAndHeaders: ModelRegistry["getApiKeyAndHeaders"];
}

export interface PollDeps {
	fetchImpl?: typeof fetch;
	now?: () => number;
	/** Bypass the TTL check (interval ticks, model_select). */
	force?: boolean;
}

export interface PollingDeps extends PollDeps {
	/** Override for tests; defaults to POLL_INTERVAL_MS. */
	pollIntervalMs?: number;
}

const FIVE_HOURS_SECONDS = 18_000;
const WEEK_SECONDS = 604_800;
const WINDOW_KEYS = ["h5", "week"] as const;

const caches = new Map<LimitProvider, PolledLimits>();
const lastGoods = new Map<LimitProvider, PolledLimits>();
const lastFetchedAt = new Map<LimitProvider, number>();
const inFlight = new Map<LimitProvider, Promise<PolledLimits>>();
/** Provider whose windows readers expose; set when a poll starts. */
let activeProvider: LimitProvider | undefined;
/** Bumped on reset/start/stop; in-flight polls capture it and drop writes if superseded. */
let generation = 0;

let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollSource: { registry: LimitsRegistry; getModel: () => unknown } | null = null;
let pollDeps: PollingDeps = {};

export function providerForModel(model: { provider?: unknown } | undefined | null): LimitProvider | undefined {
	if (model?.provider === "anthropic" || model?.provider === "openai-codex")
		return model.provider === "anthropic" ? "anthropic" : "codex";
	return undefined;
}

export function clampPct(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function pctOf(value: unknown, ...keys: string[]): number | undefined {
	const obj = record(value);
	for (const key of keys) {
		const pct = clampPct(obj?.[key]);
		if (pct !== undefined) return pct;
	}
	return undefined;
}

export function parseAnthropic(payload: unknown): ParsedLimits {
	const data = record(payload);
	const out: ParsedLimits = {};
	const h5 = pctOf(data?.five_hour, "utilization", "used_percentage");
	if (h5 !== undefined) out.h5 = { pct: h5 };
	const week = pctOf(data?.seven_day, "utilization", "used_percentage");
	if (week !== undefined) out.week = { pct: week };
	return out;
}

export function parseCodex(payload: unknown): ParsedLimits {
	const rateLimit = record(record(payload)?.rate_limit);
	const windows: unknown[] = [];
	if (rateLimit) {
		windows.push(rateLimit.primary_window, rateLimit.secondary_window);
		const additional = rateLimit.additional_rate_limits;
		if (Array.isArray(additional)) windows.push(...additional);
	}
	const out: ParsedLimits = {};
	for (const window of windows) {
		const w = record(window);
		if (!w) continue;
		const pct = pctOf(w, "used_percent");
		if (pct === undefined) continue;
		// Map by window length, not position: primary/secondary are not guaranteed.
		if (w.limit_window_seconds === FIVE_HOURS_SECONDS) out.h5 = { pct };
		else if (w.limit_window_seconds === WEEK_SECONDS) out.week = { pct };
	}
	return out;
}

export function parseLimits(provider: LimitProvider, payload: unknown): ParsedLimits {
	return provider === "anthropic" ? parseAnthropic(payload) : parseCodex(payload);
}

function snapshot(source: PolledLimits): PolledLimits {
	const out: PolledLimits = {};
	for (const key of WINDOW_KEYS) {
		const value = source[key];
		if (value) out[key] = { ...value };
	}
	return out;
}

function providerSnapshot(provider: LimitProvider, gen: number): PolledLimits {
	return gen === generation ? snapshot(caches.get(provider) ?? {}) : {};
}

/** Fresh (within TTL) windows for `provider` (default: the active one). Never fetches. */
export function getLimits(now = Date.now(), provider: LimitProvider = activeProvider!): PolledLimits {
	if (!provider) return {};
	const out: PolledLimits = {};
	for (const key of WINDOW_KEYS) {
		const value = caches.get(provider)?.[key];
		if (value && now - value.fetchedAt < POLL_INTERVAL_MS) out[key] = { ...value };
	}
	return out;
}

/** Last successfully fetched windows for `provider` (default: active), any age. Never fetches. */
export function getLastGood(provider: LimitProvider = activeProvider!): PolledLimits {
	if (!provider) return {};
	return snapshot(lastGoods.get(provider) ?? {});
}

/** Fresh polled windows over last-good (any age), fresh winning per window. */
export function getResolvedLimits(now = Date.now(), provider?: LimitProvider): PolledLimits {
	return { ...getLastGood(provider), ...getLimits(now, provider) };
}

export interface ResolveWindowOptions {
	/** `true` allows the heuristic fallback; `auto`/`false`/omitted do not. */
	enabled?: "auto" | boolean;
	now?: number;
	/** Fresh polled data; defaults to `getLimits(now)`. */
	polled?: PolledLimits;
	/** Last-good data; defaults to `getLastGood()`. */
	lastGood?: PolledLimits;
	/** Local heuristic % for this window; only consulted when `enabled` is `true`. */
	heuristic?: (window: LimitWindow) => number | undefined;
}

/**
 * Resolve one window's % (L5): fresh polled → last-good (any age,
 * in-memory only) → heuristic, the last only when `enabled: true`.
 * In `auto` with no polled/last-good data the result is `undefined`
 * (absent → hide, per L4). Never fetches, never notifies.
 */
export function resolveWindowPct(window: LimitWindow, opts: ResolveWindowOptions = {}): number | undefined {
	const pct =
		clampPct((opts.polled ?? getLimits(opts.now))[window]?.pct) ??
		clampPct((opts.lastGood ?? getLastGood())[window]?.pct);
	if (pct !== undefined) return pct;
	if (opts.enabled === true && opts.heuristic) return clampPct(opts.heuristic(window));
	return undefined;
}

/** Clear cache, last-good, in-flight and (if running) the poll timer. */
export function resetLimits(): void {
	stopLimitsPolling();
	caches.clear();
	lastGoods.clear();
	lastFetchedAt.clear();
	inFlight.clear();
	activeProvider = undefined;
}

function decodeJwtAccountId(token: string, now = Date.now()): string | undefined {
	const part = token.split(".")[1];
	if (!part) return undefined;
	try {
		const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
		// Signature/iss/aud are not verified (no key available); only
		// `exp`, when present, is honoured so an expired token is ignored.
		if (typeof payload.exp === "number" && Number.isFinite(payload.exp) && payload.exp * 1000 <= now) return undefined;
		const auth = record(payload["https://api.openai.com/auth"]);
		return typeof auth?.chatgpt_account_id === "string" ? auth.chatgpt_account_id : undefined;
	} catch {
		return undefined;
	}
}

/** Race a promise against FETCH_TIMEOUT_MS so a stuck auth lookup cannot hang a poll. */
async function withTimeout<T>(promise: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error("auth timeout")), FETCH_TIMEOUT_MS);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

/** Read a response body capped at MAX_RESPONSE_BYTES; undefined if over the cap or invalid JSON. */
async function readCappedJson(response: Response): Promise<unknown | undefined> {
	try {
		const reader = response.body?.getReader();
		if (reader) {
			const chunks: Uint8Array[] = [];
			let total = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				total += value?.byteLength ?? 0;
				if (total > MAX_RESPONSE_BYTES) {
					await reader.cancel().catch(() => undefined);
					return undefined;
				}
				if (value) chunks.push(value);
			}
			return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
		}
		const text = await response.text();
		if (text.length > MAX_RESPONSE_BYTES) return undefined;
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

async function fetchProvider(
	provider: LimitProvider,
	model: unknown,
	registry: LimitsRegistry,
	deps: PollDeps,
	gen: number,
): Promise<PolledLimits> {
	const auth = await withTimeout(
		registry.getApiKeyAndHeaders(model as Parameters<LimitsRegistry["getApiKeyAndHeaders"]>[0]),
	);
	if (gen !== generation) return {};
	if (!auth.ok) return providerSnapshot(provider, gen);
	const headers: Record<string, string> = { ...(auth.headers ?? {}) };
	const apiKey = auth.apiKey ?? headers.Authorization?.replace(/^Bearer\s+/i, "");
	if (!apiKey) return providerSnapshot(provider, gen);
	// A fresh apiKey wins over any stale Authorization header.
	headers.Authorization = `Bearer ${apiKey}`;
	if (provider === "anthropic") {
		headers["anthropic-version"] ??= "2023-06-01";
	} else {
		headers["chatgpt-account-id"] ??= decodeJwtAccountId(apiKey, (deps.now ?? Date.now)()) ?? "";
		headers["User-Agent"] ??= "codex-cli";
	}
	if (provider === "codex" && !headers["chatgpt-account-id"]) delete headers["chatgpt-account-id"];
	const url = provider === "anthropic" ? ANTHROPIC_USAGE_URL : CODEX_USAGE_URL;
	const response = await (deps.fetchImpl ?? fetch)(url, {
		method: "GET",
		headers,
		redirect: "error",
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (gen !== generation || !response.ok) return gen === generation ? providerSnapshot(provider, gen) : {};
	const payload = await readCappedJson(response);
	if (gen !== generation || payload === undefined) return gen === generation ? providerSnapshot(provider, gen) : {};
	const parsed = parseLimits(provider, payload);
	const fetchedAt = (deps.now ?? Date.now)();
	const cacheForProvider = caches.get(provider) ?? {};
	const lastGoodForProvider = lastGoods.get(provider) ?? {};
	for (const key of WINDOW_KEYS) {
		const pct = parsed[key]?.pct;
		if (pct === undefined) continue; // Absent windows never overwrite good data.
		const entry: LimitWindowData = { pct, fetchedAt };
		// Per-window last-good: a single-window success advances only that window.
		cacheForProvider[key] = entry;
		lastGoodForProvider[key] = { ...entry };
	}
	caches.set(provider, cacheForProvider);
	lastGoods.set(provider, lastGoodForProvider);
	lastFetchedAt.set(provider, fetchedAt);
	return providerSnapshot(provider, gen);
}

/**
 * Poll the current model's provider once. TTL-gated, deduped
 * in-flight per provider; failures keep the cache/last-good.
 * Never throws.
 */
export function pollLimits(
	model: { provider?: unknown } | undefined | null,
	registry: LimitsRegistry | undefined,
	deps: PollDeps = {},
): Promise<PolledLimits> {
	const provider = providerForModel(model);
	if (!provider || !registry) return Promise.resolve(activeProvider ? getLimits(Date.now(), activeProvider) : {});
	// A poll start makes this provider active, so readers stop
	// showing the previous provider's windows immediately.
	activeProvider = provider;
	const pending = inFlight.get(provider);
	if (pending) return pending;
	const now = (deps.now ?? Date.now)();
	if (!deps.force) {
		const last = lastFetchedAt.get(provider);
		if (last !== undefined && now - last < POLL_INTERVAL_MS)
			return Promise.resolve(snapshot(caches.get(provider) ?? {}));
	}
	const gen = generation;
	let promise: Promise<PolledLimits> | undefined;
	promise = (async () => {
		try {
			return await fetchProvider(provider, model, registry, deps, gen);
		} catch {
			return providerSnapshot(provider, gen);
		} finally {
			if (inFlight.get(provider) === promise) inFlight.delete(provider);
		}
	})();
	inFlight.set(provider, promise);
	return promise;
}

/** Poll the current model (e.g. on model_select), bypassing the TTL. */
export function pollCurrentModel(
	registry: LimitsRegistry,
	getModel: () => unknown,
	deps: PollDeps = {},
): Promise<PolledLimits> {
	return pollLimits(getModel() as { provider?: unknown }, registry, { ...deps, force: true });
}

export function startLimitsPolling(registry: LimitsRegistry, getModel: () => unknown, deps: PollingDeps = {}): void {
	// Last-good/cache are per-session: reset everything on start.
	resetLimits();
	pollSource = { registry, getModel };
	pollDeps = deps;
	void pollCurrentModel(registry, getModel, deps);
	pollTimer = setInterval(() => {
		if (pollSource) void pollCurrentModel(pollSource.registry, pollSource.getModel, pollDeps);
	}, deps.pollIntervalMs ?? POLL_INTERVAL_MS);
}

export function stopLimitsPolling(): void {
	// Bump the generation so any in-flight fetch drops its writes.
	generation++;
	if (pollTimer) clearInterval(pollTimer);
	pollTimer = null;
	pollSource = null;
}
