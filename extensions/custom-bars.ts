/**
 * S6 declarative custom bars, resolved through S2's `themedBar`.
 *
 * `customBars` entries with `id` `energy`/`h5`/`week` replace the
 * built-in slots; other ids append in array order. Unknown `source`
 * values are skipped with a warning (see `resolveCustomBars`).
 * `window` (minutes) and `cap` override the 5h/weekly window and
 * the `/pet limit` caps per bar, still from local session logs.
 */

import type { CustomBarConfig } from "./config.ts";

export type { CustomBarConfig };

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

export function resolveCustomBars(customBars: CustomBarConfig[]): ResolvedCustomBars {
	const bars: CustomBarConfig[] = [];
	const warnings: string[] = [];
	const seen = new Set<string>();
	for (const bar of customBars) {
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

/** Value + percentage for one bar; `window` is minutes, energy ignores it. */
export function customBarValue(bar: CustomBarConfig, now = Date.now()): CustomBarValue {
	const source = bar.source as CustomBarSource;
	const windowMinutes = bar.window;
	const windowMs =
		source !== "energy" && typeof windowMinutes === "number" && Number.isFinite(windowMinutes) && windowMinutes > 0
			? Math.min(windowMinutes, MAX_WINDOW_MINUTES) * 60_000
			: defaultWindowMs(source);
	const cap = bar.cap ?? defaultCap(source);
	if (source === "energy") return { value: state.energy, pct: pctOf(state.energy, cap), windowMs, cap };
	const usage = getUsageWindow(windowMs, false, now);
	const value = source === "costH5" || source === "costWeek" ? usage.cost : usage.tokens;
	return { value, pct: pctOf(value, cap), windowMs, cap };
}
