/**
 * Terminal widget rendering: ASCII, terminal-sprite and Electron-fallback paths.
 */

import { bar, c, dim } from "./colors.ts";
import { broadcastState, launchElectron, shouldUseAsciiFallback, stopElectron } from "./electron-manager.ts";
import { buildFrame, MOOD_COLOR } from "./mons.ts";
import { getNativePetdexFrame } from "./petdex-native-renderer.ts";
import { getRenderedPetFrame } from "./petdex-renderer.ts";
import { buildNativePetWidget, buildTextPetWidget } from "./petdex-widget.ts";
import { asciiMon, displayName, runtime, widgetColumns } from "./runtime.ts";
import { buildLargeFrame, hasLargeArt } from "./sprites.ts";
import { state } from "./state.ts";
import { prepareTerminalSprite, terminalSprite } from "./terminal-sprite.ts";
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

export function usageBarColor(pct: number): number {
	return pct >= 90 ? 203 : pct >= 70 ? 214 : 84;
}

/** One compact line: energy + 5h + weekly usage bars, kept on a single row. */
export function statusMeterLine(): string {
	const u = getUsageWindows();
	const p5 = usagePct(u.h5.tokens, state.cap5h);
	const pW = usagePct(u.week.tokens, state.capWeek);
	const energy = `${c(203, "\u2665")}${dim(bar(state.energy, 4))} ${dim(String(Math.round(state.energy)))}`;
	const five = `${dim("5h")} ${c(usageBarColor(p5), bar(p5, 6))} ${dim(`${Math.round(p5)}%`)}`;
	const week = `${dim("wk")} ${c(usageBarColor(pW), bar(pW, 6))} ${dim(`${Math.round(pW)}%`)}`;
	return `${energy}  ${five}  ${week}`;
}

export function renderAsciiFrame(): string[] {
	const m = asciiMon();
	const frameIdx = Math.floor(state.frameIdx / 3);
	const frameOpts = { lively: state.energy > 60, weak: state.energy < 15 };
	const frame =
		state.size === "large" && hasLargeArt(state.asciiPetKey)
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
			terminalSprite.petKey.size !== state.size;
		if (needsPrep) void prepareTerminalSprite();

		const nameColor = 117;
		const status = statusLines(nameColor, "Petdex", messageColor, maxColumns);
		const meter = statusMeterLine();
		const extras = [...status, meter];

		if (terminalSprite.nativePet) {
			const frame = getNativePetdexFrame(
				terminalSprite.nativePet,
				state.mood,
				Math.floor(state.frameIdx / 2),
				state.lastIntent,
			);
			if (frame) {
				const signature = ["native", state.imagePetSlug, frame.filename, ...extras].join("\n");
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
							meterLine: meter,
							terminalRows: process.stdout.rows,
						}),
					{ placement: "belowEditor" },
				);
				return;
			}
		} else if (terminalSprite.ansiPet) {
			const frameLines = getRenderedPetFrame(terminalSprite.ansiPet, state.mood, state.frameIdx, state.lastIntent);
			const lines = [...frameLines, ...extras];
			const signature = ["text:sprite", ...lines].join("\n");
			if (signature === runtime.lastRendered) return;
			runtime.lastRendered = signature;
			lastCheapSignature = "";
			runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), { placement: "belowEditor" });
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
			const lines = [...status, statusMeterLine()];
			const signature = ["text:electron", ...lines].join("\n");
			if (signature === runtime.lastRendered) return;
			runtime.lastRendered = signature;
			lastCheapSignature = "";
			runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), {
				placement: "belowEditor",
			});
			return;
		}
		// otherwise fall through to the ASCII renderer below as a live fallback
	}

	// ASCII path
	// Cheap signature: the frame only changes every 3rd tick, so skip
	// building frame/status/meter on the other two.
	const usage = getUsageWindows();
	const cheapSignature = [
		state.mood,
		Math.floor(state.frameIdx / 3),
		state.message,
		Math.round(state.energy),
		state.energy > 60,
		state.energy < 15,
		state.size,
		state.asciiPetKey,
		state.nick,
		state.style,
		state.imagePetSlug,
		state.cap5h,
		state.capWeek,
		usage.h5.tokens,
		usage.week.tokens,
		maxColumns,
	].join("\n");
	if (cheapSignature === lastCheapSignature) return;
	lastCheapSignature = cheapSignature;
	const lines = renderAsciiFrame();
	const nameColor = m.color;
	const tag = m.tag;
	const status = statusLines(nameColor, tag, messageColor, maxColumns);
	lines.push(...status);
	lines.push(statusMeterLine());

	const signature = ["text:ascii", ...lines].join("\n");
	if (signature === runtime.lastRendered) return;
	runtime.lastRendered = signature;
	runtime.ctxRef.ui.setWidget("pokepet", () => buildTextPetWidget({ lines }), { placement: "belowEditor" });
}
