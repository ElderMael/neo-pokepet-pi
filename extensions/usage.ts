/**
 * Rolling-window token/cost usage, read from pi's own session logs.
 *
 * IMPORTANT: the real Anthropic/OpenAI weekly + 5-hour *subscription* limits are
 * NOT exposed to extensions (and aren't stored locally), so this cannot show
 * "remaining vs the provider's limit". Instead it measures actual *consumption*
 * (tokens + cost) over the last 5 hours and last 7 days from the session logs
 * under ~/.pi/agent/sessions/ and renders it against user-configurable caps.
 *
 * Each log line looks like:
 *   {"timestamp":"2026-05-27T10:39:43.631Z","message":{"usage":{
 *      "input":6,"output":6,"cacheRead":0,"cacheWrite":2559,
 *      "totalTokens":2571,"cost":{"total":0.0161}}}}
 *
 * Results are cached for a short TTL because render() runs several times/sec.
 */

import { closeSync, type Dirent, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

const SESSIONS_DIR = process.env.PI_POKEPET_SESSIONS_DIR || join(homedir(), ".pi", "agent", "sessions");
export const FIVE_HOURS_MS = 5 * 3600 * 1000;
export const WEEK_MS = 7 * 86_400 * 1000;
/** Longest custom-bar window (30 days), the single bound: config
 *  drops larger windows, `customBarValue` clamps to it. */
export const MAX_WINDOW_MINUTES = 43200;
export const MAX_WINDOW_MS = MAX_WINDOW_MINUTES * 60_000;
const CACHE_TTL_MS = 60_000;
const MAX_FILE_CACHE = 5000;
const MAX_SESSION_FILES = 5000;
const MAX_WALK_DEPTH = 4;

export interface UsageWindow {
	tokens: number;
	cost: number;
}
export interface UsageWindows {
	h5: UsageWindow;
	week: UsageWindow;
}

interface UsageObj {
	totalTokens?: number;
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	cost?: { total?: number };
}
interface LogEntry {
	timestamp?: string;
	usage?: UsageObj;
	message?: { timestamp?: string; usage?: UsageObj };
}

let cache: { at: number; data: UsageWindows } | null = null;
const windowCache = new Map<number, { at: number; data: UsageWindow }>();

export function listSessionFiles(): string[] {
	const out: string[] = [];
	const walk = (dir: string, depth: number): void => {
		if (depth > MAX_WALK_DEPTH || out.length >= MAX_SESSION_FILES) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= MAX_SESSION_FILES) return;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full, depth + 1);
			else if (entry.isFile() && entry.name.endsWith(".jsonl")) out.push(full);
		}
	};
	walk(SESSIONS_DIR, 0);
	return out;
}

function tokensOf(u: UsageObj): number {
	if (typeof u.totalTokens === "number") return u.totalTokens;
	return (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
}

interface ParsedEntry {
	t: number;
	tokens: number;
	cost: number;
}
const fileCache = new Map<string, { mtimeMs: number; size: number; horizon: number; entries: ParsedEntry[] }>();

/** Read lines in 1 MiB chunks so arbitrarily large session files are parsed
 * instead of dropped, without materialising the whole file at once. */
function* readLinesChunked(file: string): Generator<string> {
	const fd = openSync(file, "r");
	try {
		const chunk = Buffer.alloc(1024 * 1024);
		const decoder = new StringDecoder("utf8");
		let buf = "";
		let start = 0;
		for (;;) {
			const n = readSync(fd, chunk, 0, chunk.length, null);
			if (n === 0) break;
			buf += decoder.write(chunk.subarray(0, n));
			let nl = buf.indexOf("\n", start);
			while (nl !== -1) {
				yield buf.slice(start, nl);
				start = nl + 1;
				nl = buf.indexOf("\n", start);
			}
			// Drop the consumed prefix so buf stays bounded.
			if (start > 0 && start >= buf.length / 2) {
				buf = buf.slice(start);
				start = 0;
			}
		}
		buf += decoder.end();
		if (start < buf.length) yield buf.slice(start);
	} finally {
		closeSync(fd);
	}
}

/** Parse entries at least `horizonMs` back (default 7d). A cache hit
 * needs a stored horizon >= the requested one, else it re-parses. */
export function parseFile(file: string, now: number, horizonMs = WEEK_MS): ParsedEntry[] {
	const horizon = Number.isFinite(horizonMs) && horizonMs > 0 ? horizonMs : WEEK_MS;
	const stat = statSync(file);
	const cutoff = now - horizon;
	const hit = fileCache.get(file);
	if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size && hit.horizon >= horizon) {
		// Refresh LRU position so recently used files survive eviction.
		fileCache.delete(file);
		fileCache.set(file, hit);
		// Re-filter by the moved cutoff; stored entries may predate it.
		return hit.entries.filter((e) => e.t >= cutoff);
	}
	const entries: ParsedEntry[] = [];
	for (const line of readLinesChunked(file)) {
		if (!line.includes('"usage"')) continue;
		try {
			const entry = JSON.parse(line) as LogEntry;
			const msg = entry.message ?? entry;
			const u = msg.usage ?? entry.usage;
			if (!u) continue;
			const t = Date.parse(entry.timestamp ?? entry.message?.timestamp ?? "");
			if (Number.isNaN(t) || t < cutoff) continue;
			entries.push({ t, tokens: tokensOf(u), cost: typeof u.cost?.total === "number" ? u.cost.total : 0 });
		} catch {}
	}
	while (fileCache.size >= MAX_FILE_CACHE) fileCache.delete(fileCache.keys().next().value!);
	fileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, horizon, entries });
	return entries;
}

/** Tokens + cost in one window of `windowMs` from local logs (cached briefly per window). */
export function getUsageWindow(windowMs: number, force = false, now = Date.now()): UsageWindow {
	if (!Number.isFinite(windowMs) || windowMs <= 0) return { tokens: 0, cost: 0 };
	const key = Math.min(windowMs, MAX_WINDOW_MS);
	if (!force) {
		const hit = windowCache.get(key);
		if (hit && now - hit.at < CACHE_TTL_MS) return hit.data;
	}
	const data: UsageWindow = { tokens: 0, cost: 0 };
	for (const file of listSessionFiles()) {
		let entries: ParsedEntry[];
		try {
			entries = parseFile(file, now, key);
		} catch {
			entries = [];
		}
		for (const e of entries) {
			const age = now - e.t;
			if (age >= 0 && age <= key) {
				data.tokens += e.tokens;
				data.cost += e.cost;
			}
		}
	}
	windowCache.set(key, { at: now, data });
	return data;
}

/** Tokens + cost consumed in the last 5 hours and last 7 days (cached briefly). */
export function getUsageWindows(force = false): UsageWindows {
	const now = Date.now();
	if (!force && cache && now - cache.at < CACHE_TTL_MS) return cache.data;
	let data: UsageWindows;
	try {
		data = { h5: getUsageWindow(FIVE_HOURS_MS, force, now), week: getUsageWindow(WEEK_MS, force, now) };
	} catch {
		data = cache?.data ?? { h5: { tokens: 0, cost: 0 }, week: { tokens: 0, cost: 0 } };
	}
	cache = { at: now, data };
	return data;
}

export function invalidateUsageCache(): void {
	cache = null;
	windowCache.clear();
	fileCache.clear();
}

/** Compact token count: 9_600_000 -> "9.6M". */
export function fmtTokens(n: number): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
	if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
	if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
	return String(Math.round(n));
}

/** Parse a cap like "10m", "10M", "1.5b", "10000000" into a token count. */
export function parseCap(input: string): number | null {
	const m = input
		.trim()
		.toLowerCase()
		.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
	if (!m) return null;
	const mult = m[2] === "b" ? 1e9 : m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1;
	const out = Math.round(Number.parseFloat(m[1]!) * mult);
	return out > 0 ? out : null;
}
