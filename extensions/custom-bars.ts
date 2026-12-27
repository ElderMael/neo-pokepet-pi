/**
 * S6 declarative custom bars, resolved through S2's `themedBar`.
 *
 * `customBars` entries with `id` `energy`/`h5`/`week` replace the
 * built-in slots; other ids append in array order. Unknown `source`
 * values are skipped with a warning (see `resolveCustomBars`).
 * `window` (minutes) and `cap` override the 5h/weekly window and
 * the `/pet limit` caps per bar, still from local session logs.
 */

import {
	type CustomBarConfig,
	MAX_CELLS,
	MAX_CUSTOM_BARS,
	MAX_GLYPH_LENGTH,
	MAX_LABEL_LENGTH,
	MAX_MESSAGES_PER_BUCKET,
} from "./config.ts";

export type { CustomBarConfig };

import { getLimits, type PolledLimits } from "./limits.ts";
import { state } from "./state.ts";
import { FIVE_HOURS_MS, getUsageWindow, MAX_WINDOW_MINUTES, WEEK_MS } from "./usage.ts";

export const CUSTOM_BAR_SOURCES = ["energy", "h5", "week", "costH5", "costWeek"] as const;
export type CustomBarSource = (typeof CUSTOM_BAR_SOURCES)[number];
export const BUILTIN_BAR_IDS = ["energy", "h5", "week"] as const;
/** Bars per meter row; overflow wraps to a second row, never drops. */
export const BARS_PER_ROW = 3;

export function isCustomBarSource(value: unknown): value is CustomBarSource {
	return typeof value === "string" && (CUSTOM_BAR_SOURCES as readonly string[]).includes(value);
}

export interface ResolvedCustomBars {
	/** Visible bars with a known source; first occurrence of an id wins. */
	bars: CustomBarConfig[];
	warnings: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBoundedText = (v: unknown, max: number): v is string =>
	typeof v === "string" && v.length > 0 && v.length <= max;
const isBoundedCap = (v: unknown): v is number => isFiniteNumber(v) && v > 0 && v <= 1e12;

/** Drop invalid optional fields, keep a bar only with a bounded id/label/source. */
function normalizeCustomBar(raw: unknown): CustomBarConfig | undefined {
	if (!isRecord(raw) || !isBoundedText(raw.id, MAX_LABEL_LENGTH) || !isBoundedText(raw.label, MAX_LABEL_LENGTH))
		return undefined;
	if (!isBoundedText(raw.source, MAX_LABEL_LENGTH)) return undefined;
	const bar: CustomBarConfig = { id: raw.id, label: raw.label, source: raw.source };
	if (isFiniteNumber(raw.window) && raw.window > 0 && raw.window <= MAX_WINDOW_MINUTES) bar.window = raw.window;
	if (isBoundedCap(raw.cap)) bar.cap = raw.cap;
	if (typeof raw.cells === "number" && Number.isInteger(raw.cells) && raw.cells >= 1 && raw.cells <= MAX_CELLS)
		bar.cells = raw.cells;
	if (
		isRecord(raw.glyphs) &&
		isBoundedText(raw.glyphs.filled, MAX_GLYPH_LENGTH) &&
		isBoundedText(raw.glyphs.empty, MAX_GLYPH_LENGTH)
	)
		bar.glyphs = { filled: raw.glyphs.filled, empty: raw.glyphs.empty };
	if (Array.isArray(raw.thresholds)) {
		const thresholds = raw.thresholds
			.slice(0, MAX_MESSAGES_PER_BUCKET)
			.flatMap((t) => (isRecord(t) && isFiniteNumber(t.pct) && t.pct >= 0 && t.pct <= 100 ? [{ pct: t.pct }] : []));
		if (thresholds.length) bar.thresholds = thresholds;
	}
	if (typeof raw.visible === "boolean") bar.visible = raw.visible;
	return bar;
}

export function resolveCustomBars(customBars: unknown): ResolvedCustomBars {
	const bars: CustomBarConfig[] = [];
	const warnings: string[] = [];
	if (!Array.isArray(customBars)) return { bars, warnings };
	const seen = new Set<string>();
	for (const raw of customBars.slice(0, MAX_CUSTOM_BARS)) {
		const bar = normalizeCustomBar(raw);
		if (!bar) continue;
		if (bar.visible === false) continue;
		if (!isCustomBarSource(bar.source)) {
			warnings.push(`custom bar "${bar.id}": unknown source "${bar.source}"`);
			continue;
		}
		if (seen.has(bar.id)) continue;
		seen.add(bar.id);
		bars.push(bar);
	}
	return { bars, warnings };
}

export interface CustomBarValue {
	/** Raw value: energy points, tokens, or dollars for cost sources. */
	value: number;
	/** `value` as a percentage of `cap` (0 when no cap), clamped 0–100. */
	pct: number;
	windowMs: number;
	cap: number;
}

function pctOf(value: number, cap: number): number {
	if (!Number.isFinite(cap) || cap <= 0) return 0;
	if (!Number.isFinite(value)) return value > 0 ? 100 : 0;
	return Math.max(0, Math.min(100, (value / cap) * 100));
}

function defaultWindowMs(source: CustomBarSource): number {
	return source === "h5" || source === "costH5" ? FIVE_HOURS_MS : WEEK_MS;
}

function defaultCap(source: CustomBarSource): number {
	return source === "h5" ? state.cap5h : source === "week" ? state.capWeek : source === "energy" ? 100 : 0;
}

/** Value + percentage for one bar; `window` is minutes, energy ignores it.
 *  A fresh polled `h5`/`week` % (see limits.ts) overrides the local
 *  token/cap percentage for that source; other sources are local. */
export function customBarValue(bar: CustomBarConfig, now = Date.now(), polled?: PolledLimits): CustomBarValue {
	if (!isRecord(bar) || !isCustomBarSource(bar.source)) return { value: 0, pct: 0, windowMs: WEEK_MS, cap: 0 };
	const source = bar.source;
	const nowMs = Number.isFinite(now) ? now : Date.now();
	const windowMinutes = bar.window;
	const windowMs =
		source !== "energy" && typeof windowMinutes === "number" && Number.isFinite(windowMinutes) && windowMinutes > 0
			? Math.min(windowMinutes, MAX_WINDOW_MINUTES) * 60_000
			: defaultWindowMs(source);
	const fallbackCap = defaultCap(source);
	const cap = isBoundedCap(bar.cap) ? bar.cap : isBoundedCap(fallbackCap) ? fallbackCap : source === "energy" ? 100 : 0;
	if (source === "energy") {
		const value = Number.isFinite(state.energy) ? Math.max(0, state.energy) : 0;
		return { value, pct: pctOf(value, cap), windowMs, cap };
	}
	const usage = getUsageWindow(windowMs, false, nowMs);
	const raw = source === "costH5" || source === "costWeek" ? usage.cost : usage.tokens;
	const value = Number.isFinite(raw) ? Math.max(0, raw) : 0;
	if (source === "h5" || source === "week") {
		const polledPct = (polled ?? getLimits(nowMs))[source]?.pct;
		if (typeof polledPct === "number" && Number.isFinite(polledPct))
			return { value, pct: Math.max(0, Math.min(100, polledPct)), windowMs, cap };
	}
	return { value, pct: pctOf(value, cap), windowMs, cap };
}
