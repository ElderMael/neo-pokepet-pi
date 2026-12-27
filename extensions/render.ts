/**
 * Terminal widget rendering: ASCII, terminal-sprite and Electron-fallback paths.
 */

import { statSync } from "node:fs";
import { bar, c, dim, sanitizeGlyph } from "./colors.ts";
import { type BarsConfig, clampZoom, loadConfig, surgeCells, usesLargeArt } from "./config.ts";
import { BARS_PER_ROW, type CustomBarConfig, customBarValue, resolveCustomBars } from "./custom-bars.ts";
import { orderPetLines } from "./dialog.ts";
import { broadcastState, launchElectron, shouldUseAsciiFallback, stopElectron } from "./electron-manager.ts";
import { getResolvedLimits, type LimitWindow, type PolledLimits, resolveWindowPct } from "./limits.ts";
import { buildFrame, MOOD_COLOR } from "./mons.ts";
import { getNativePetdexFrame } from "./petdex-native-renderer.ts";
import { getRenderedPetFrame } from "./petdex-renderer.ts";
import { buildNativePetWidget, buildTextPetWidget } from "./petdex-widget.ts";
import { asciiMon, displayName, runtime, widgetColumns } from "./runtime.ts";
import { buildLargeFrame, hasLargeArt } from "./sprites.ts";
import { state } from "./state.ts";
import { prepareTerminalSprite, terminalSprite } from "./terminal-sprite.ts";
import { colorizeValue, resolveColor, resolveLiveTheme, type ThemeSource } from "./theme.ts";
import { getUsageWindows } from "./usage.ts";

let lastCheapSignature = "";

export function wrapPlain(text: string, maxColumns: number): string[] {
	const clean = text.replace(/\s+/g, " ").trim();
	if (!clean) return [""];

	const lines: string[] = [];
	let line = "";
	for (const word of clean.split(" ")) {
		if (word.length > maxColumns) {
			if (line) {
				lines.push(line);
				line = "";
			}
			for (let i = 0; i < word.length; i += maxColumns) lines.push(word.slice(i, i + maxColumns));
			continue;
		}
		const candidate = line ? `${line} ${word}` : word;
		if (candidate.length <= maxColumns) line = candidate;
		else {
			lines.push(line);
			line = word;
		}
	}
	if (line) lines.push(line);
	return lines;
}

export function statusLines(nameColor: number, tag: string, messageColor: number, maxColumns: number): string[] {
	const plain = `${displayName()} ${tag}  ${state.message}`.trim();
	return wrapPlain(plain, maxColumns).map((line, idx) => (idx === 0 ? c(nameColor, line) : c(messageColor, line)));
}

export function usagePct(used: number, cap: number): number {
	return Math.max(0, Math.min(100, (used / Math.max(1, cap)) * 100));
}

/** Threshold colours: below lowest 84, lowest band 214, middle bands 226, highest 203; a single threshold maps to 214. */
export function usageBarColor(pct: number, thresholds: { pct: number }[] = [{ pct: 70 }, { pct: 90 }]): number {
	const pcts = [
		...new Set(
			(Array.isArray(thresholds) ? thresholds : []).flatMap((t) => (t && Number.isFinite(t.pct) ? [t.pct] : [])),
		),
	].sort((a, b) => a - b);
	if (!pcts.length || !Number.isFinite(pct)) return 84;
	const crossed = pcts.filter((p) => pct >= p).length;
	if (crossed === 0) return 84;
	if (pcts.length === 1 || crossed === 1) return 214;
	return crossed === pcts.length ? 203 : 226;
}

/** S6 primitive: one bar, coloured by `color` when resolvable, else by thresholds. */
export function themedBar(
	pct: number,
	cells: number,
	glyphs: BarsConfig["glyphs"],
	color: string | number | undefined,
	theme: ThemeSource | undefined,
	thresholds: { pct: number }[],
): string {
	const rendered = bar(pct, cells, glyphs);
	return color !== undefined && resolveColor(color, theme) !== undefined
		? colorizeValue(color, theme, rendered)
		: c(usageBarColor(pct, thresholds), rendered);
}

function energySegment(
	pct: number,
	cells: number,
	glyphs: BarsConfig["glyphs"],
	color: string | number | undefined,
	theme: ThemeSource,
	thresholds: { pct: number }[],
): string {
	// Surge past 100: golden (256:220) cells appended past the full bar.
	const surge = surgeCells(state.energy, cells);
	const surgeBar = surge ? c(220, sanitizeGlyph(glyphs.filled, "▓").repeat(surge)) : "";
	return `${c(203, "\u2665")}${themedBar(pct, cells, glyphs, color, theme, thresholds)}${surgeBar} ${dim(String(Math.round(state.energy)))}`;
}

function usageSegment(
	label: string,
	pct: number,
	cells: number,
	glyphs: BarsConfig["glyphs"],
	color: string | number | undefined,
	theme: ThemeSource,
	thresholds: { pct: number }[],
	suffix: string,
): string {
	return `${dim(label)} ${themedBar(pct, cells, glyphs, color, theme, thresholds)} ${dim(suffix)}`;
}

/** Segment for one resolved custom bar, through `themedBar`. */
function customSegment(barDef: CustomBarConfig, bars: BarsConfig, theme: ThemeSource, polled: PolledLimits): string {
	const { value, pct } = customBarValue(barDef, Date.now(), polled);
	const glyphs = barDef.glyphs ?? bars.glyphs;
	const thresholds = barDef.thresholds ?? bars.thresholds;
	const color = bars.colors[barDef.id] ?? bars.colors[barDef.source];
	const cells =
		barDef.cells ??
		(barDef.source === "energy"
			? bars.cells.energy
			: barDef.source === "week" || barDef.source === "costWeek"
				? bars.cells.week
				: bars.cells.h5);
	if (barDef.source === "energy") return energySegment(pct, cells, glyphs, color, theme, thresholds);
	const suffix =
		barDef.source === "costH5" || barDef.source === "costWeek" ? `$${value.toFixed(2)}` : `${Math.round(pct)}%`;
	return usageSegment(barDef.label, pct, cells, glyphs, color, theme, thresholds, suffix);
}

/** Meter rows: built-ins first (replaced by id), custom bars appended in order, wrapped by `BARS_PER_ROW`, never dropped. */
/** SPIKE auto-detection: OAuth subscription on anthropic/openai-codex only. */
export function hasLimits(model: { provider: string } | undefined, oauth: boolean): boolean {
	return !!model && oauth && (model.provider === "anthropic" || model.provider === "openai-codex");
}

export interface WindowVisibility {
	h5: boolean;
	week: boolean;
}

/** Per-window visibility (L4/L5). `false` hides both, `true` shows both
 *  (heuristic % via `resolveWindowPct`). In `auto`, `polled` is the
 *  resolved fresh+last-good view: a window shows only when it has
 *  data; with no data at all both hide (no heuristic in `auto`).
 *  Energy always shows. */
export function windowVisibility(
	enabled: "auto" | boolean | undefined,
	hasLimit: boolean,
	polled: PolledLimits,
): WindowVisibility {
	if (enabled === false) return { h5: false, week: false };
	if (enabled === true) return { h5: true, week: true };
	if (hasLimit && (polled.h5 || polled.week)) return { h5: !!polled.h5, week: !!polled.week };
	return { h5: false, week: false };
}

export function statusMeterLines(
	bars: BarsConfig = loadConfig().bars,
	theme: ThemeSource = resolveLiveTheme(bars.theme) ?? {},
	customBars: CustomBarConfig[] = loadConfig().customBars,
	warn?: (message: string) => void,
	showLimits?: WindowVisibility,
): string[] {
	const { bars: resolved, warnings } = resolveCustomBars(customBars);
	for (const warning of warnings) warn?.(warning);
	// Resolved (fresh polled over last-good) % wins per window; see
	// `resolveWindowPct` for the last-good → heuristic fallback order.
	const polled = getResolvedLimits();
	const byId = new Map(resolved.map((barDef) => [barDef.id, barDef]));
	const segments: string[] = [];
	for (const id of ["energy", "h5", "week"] as const) {
		if (id !== "energy" && showLimits?.[id] === false && !byId.has(id)) continue;
		const replacement = byId.get(id);
		if (replacement) {
			segments.push(customSegment(replacement, bars, theme, polled));
			continue;
		}
		if (id === "energy")
			segments.push(
				energySegment(
					usagePct(state.energy, 100),
					bars.cells.energy,
					bars.glyphs,
					bars.colors.energy,
					theme,
					bars.thresholds,
				),
			);
		else {
			// L5: polled → last-good → heuristic (only when this window is
			// shown, i.e. `enabled: true` semantics; an omitted `showLimits`
			// keeps the legacy local fallback).
			const pct = resolveWindowPct(id, {
				enabled: showLimits?.[id] ?? true,
				heuristic: (window: LimitWindow) =>
					usagePct(getUsageWindows()[window].tokens, window === "h5" ? state.cap5h : state.capWeek),
			});
			if (pct === undefined) continue;
			segments.push(
				usageSegment(
					id === "h5" ? "5h" : "wk",
					pct,
					id === "h5" ? bars.cells.h5 : bars.cells.week,
					bars.glyphs,
					bars.colors[id],
					theme,
					bars.thresholds,
					`${Math.round(pct)}%`,
				),
			);
		}
	}
	for (const barDef of resolved) {
		if (["energy", "h5", "week"].includes(barDef.id)) continue;
		if (
			(barDef.source === "h5" && showLimits?.h5 === false) ||
			(barDef.source === "week" && showLimits?.week === false)
		)
			continue;
		segments.push(customSegment(barDef, bars, theme, polled));
	}
	const rows: string[] = [];
	for (let i = 0; i < segments.length; i += BARS_PER_ROW) rows.push(segments.slice(i, i + BARS_PER_ROW).join("  "));
	return rows;
}

/** First meter row only; overflow lives in `statusMeterLines` (render uses that). */
export function statusMeterLine(
	bars: BarsConfig = loadConfig().bars,
	theme: ThemeSource = resolveLiveTheme(bars.theme) ?? {},
	customBars: CustomBarConfig[] = loadConfig().customBars,
	warn?: (message: string) => void,
): string {
	return statusMeterLines(bars, theme, customBars, warn)[0] ?? "";
}

export function renderAsciiFrame(): string[] {
	const m = asciiMon();
	const frameIdx = Math.floor(state.frameIdx / 3);
	const frameOpts = { lively: state.energy > 60, weak: state.energy < 15 };
	const frame =
		// Effective size: preset × config.zoom; zoom 1.0 keeps v0.2.10 gate.
		usesLargeArt(state.size, loadConfig().zoom) && hasLargeArt(state.asciiPetKey)
			? buildLargeFrame(state.asciiPetKey, state.mood, frameIdx, frameOpts)
			: buildFrame(m, state.mood, frameIdx, frameOpts);
	const bodyColor = MOOD_COLOR[state.mood] ?? m.color;
	return frame.map((line) => c(bodyColor, line));
}

export function render(): void {
	if (!runtime.ctxRef?.hasUI) return;
	if (!state.visible) {
		runtime.ctxRef.ui.setWidget("pokepet", undefined);
		if (runtime.lastRendered !== "hidden") {
			stopElectron();
			runtime.lastRendered = "hidden";
			lastCheapSignature = "";
		}
		return;
	}

	const config = loadConfig();
	const warnMeter = (message: string) => runtime.ctxRef?.ui.notify(message, "error");
	const showLimits = windowVisibility(
		config.bars.enabled,
		hasLimits(
			runtime.ctxRef.model,
			runtime.ctxRef.model ? runtime.ctxRef.modelRegistry.isUsingOAuth(runtime.ctxRef.model) : false,
		),
		getResolvedLimits(),
	);
	const dialog = config.dialog;
	const zoom = clampZoom(config.zoom);
	const maxColumns = widgetColumns();
	const m = asciiMon();
	const messageColor =
		state.mood === "working" || state.mood === "thinking"
			? 226
			: state.mood === "panic"
				? 203
				: state.mood === "happy"
					? 84
					: 250;

	if (state.style === "terminal") {
		// Petdex sprite rendered INSIDE the terminal widget (no Electron window).
		const needsPrep =
			(!terminalSprite.ansiPet && !terminalSprite.nativePet && !terminalSprite.unsupported) ||
			!terminalSprite.petKey ||
			terminalSprite.petKey.slug !== state.imagePetSlug ||
			terminalSprite.petKey.cols !== maxColumns ||
			terminalSprite.petKey.size !== state.size ||
			terminalSprite.petKey.zoom !== zoom;
		if (needsPrep) void prepareTerminalSprite();

		const nameColor = 117;
		const status = statusLines(nameColor, "Petdex", messageColor, maxColumns);
		const meterLines = statusMeterLines(undefined, undefined, undefined, warnMeter, showLimits);
		const extras = [...status, ...meterLines];

		if (terminalSprite.nativePet) {
			const frame = getNativePetdexFrame(
				terminalSprite.nativePet,
				state.mood,
				Math.floor(state.frameIdx / 2),
				state.lastIntent,
			);
			if (frame) {
				const signature = [
					"native",
					state.size,
					zoom,
					dialog.placement,
					dialog.position,
					state.imagePetSlug,
					frame.filename,
					...extras,
				].join("\n");
				if (signature === runtime.lastRendered) return;
				runtime.lastRendered = signature;
				lastCheapSignature = "";
				const imageId = runtime.termImageId++;
				runtime.ctxRef.ui.setWidget(
					"pokepet",
					() =>
						buildNativePetWidget({
							frame,
							imageId,
							size: state.size,
							statusLines: status,
							meterLines,
							terminalRows: process.stdout.rows,
							zoom,
							position: dialog.position,
						}),
					{ placement: dialog.placement },
				);
				return;
			}
		} else if (terminalSprite.ansiPet) {
			const frameLines = getRenderedPetFrame(terminalSprite.ansiPet, state.mood, state.frameIdx, state.lastIntent);
			const lines = orderPetLines(frameLines, extras, dialog.position);
			const signature = ["text:sprite", state.size, zoom, dialog.placement, dialog.position, ...lines].join("\n");
			if (signature === runtime.lastRendered) return;
			runtime.lastRendered = signature;
			lastCheapSignature = "";
			runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), { placement: dialog.placement });
			return;
		}
		// Not prepared yet — fall through to the live ASCII pet until frames are ready.
	}

	if (state.style === "image") {
		// Launch Electron if not running (self-heals a missing runtime once).
		launchElectron();
		// Broadcast state changes
		broadcastState();

		// When the Electron window can't run yet (installing / headless / failed),
		// show the live ASCII pet in the terminal so there is always a companion.
		if (!shouldUseAsciiFallback()) {
			const nameColor = 117;
			const tag = "Petdex";
			const status = statusLines(nameColor, tag, messageColor, maxColumns);
			const lines = orderPetLines(
				[],
				[...status, ...statusMeterLines(undefined, undefined, undefined, warnMeter, showLimits)],
				dialog.position,
			);
			const signature = ["text:electron", dialog.position, ...lines].join("\n");
			if (signature === runtime.lastRendered) return;
			runtime.lastRendered = signature;
			lastCheapSignature = "";
			runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), {
				placement: dialog.placement,
			});
			return;
		}
		// otherwise fall through to the ASCII renderer below as a live fallback
	}

	// ASCII path
	// Cheap signature: the frame only changes every 3rd tick, so skip
	// building frame/status/meter on the other two.
	const usage = getUsageWindows();
	const barsConfig = loadConfig().bars;
	const liveTheme = resolveLiveTheme(barsConfig.theme);
	let liveThemeStat = "";
	if (liveTheme?.sourcePath) {
		try {
			const stat = statSync(liveTheme.sourcePath);
			liveThemeStat = `${liveTheme.sourcePath}:${stat.mtimeMs}:${stat.size}:${stat.ino}`;
		} catch {
			/* missing theme file: signature stays empty */
		}
	}
	const cheapSignature = [
		state.mood,
		Math.floor(state.frameIdx / 3),
		state.message,
		Math.round(state.energy),
		state.energy > 60,
		state.energy < 15,
		state.size,
		zoom,
		state.asciiPetKey,
		state.nick,
		state.style,
		state.imagePetSlug,
		state.cap5h,
		state.capWeek,
		JSON.stringify(barsConfig),
		JSON.stringify(loadConfig().customBars),
		JSON.stringify(dialog),
		liveThemeStat,
		process.env.COLORTERM,
		process.env.TERM,
		process.env.NO_COLOR,
		usage.h5.tokens,
		usage.week.tokens,
		JSON.stringify(getResolvedLimits()),
		maxColumns,
	].join("\n");
	if (cheapSignature === lastCheapSignature) return;
	lastCheapSignature = cheapSignature;
	const nameColor = m.color;
	const tag = m.tag;
	const status = statusLines(nameColor, tag, messageColor, maxColumns);
	const lines = orderPetLines(
		renderAsciiFrame(),
		[...status, ...statusMeterLines(undefined, undefined, undefined, warnMeter, showLimits)],
		dialog.position,
	);

	const signature = ["text:ascii", state.size, zoom, dialog.position, ...lines].join("\n");
	if (signature === runtime.lastRendered) return;
	runtime.lastRendered = signature;
	runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), { placement: dialog.placement });
}
