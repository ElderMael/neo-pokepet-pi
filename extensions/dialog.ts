/**
 * Dialog axes: `placement` is the only `setWidget` value
 * (`aboveEditor`/`belowEditor`); `position` is relative
 * to the pet, inside one widget. `left`/`right` join
 * pre-rendered pet and status lines into one Text row
 * set. Native images have no row primitive in pi-tui
 * (`Container` is vertical-only and `Image` returns
 * full-width rows), so native `left`/`right` fall
 * back to the documented `below` stack.
 */

import { configPath, type DialogConfig, updateConfig } from "./config.ts";

export type DialogPosition = DialogConfig["position"];
export type DialogPlacement = DialogConfig["placement"];

/** One token sets both axes, deterministically. */
export const DIALOG_PRESETS: Record<string, DialogConfig> = Object.assign(Object.create(null), {
	above: { placement: "aboveEditor", position: "above" },
	below: { placement: "belowEditor", position: "below" },
	left: { placement: "belowEditor", position: "left" },
	right: { placement: "belowEditor", position: "right" },
	aboveEditor: { placement: "aboveEditor", position: "above" },
	belowEditor: { placement: "belowEditor", position: "below" },
});

function presetFor(key: string): DialogConfig | undefined {
	return Object.hasOwn(DIALOG_PRESETS, key) ? DIALOG_PRESETS[key] : undefined;
}

/** Parse a `/pet dialog` token; null when unknown (no write). */
export function parseDialogPreset(value: string): DialogConfig | null {
	const key = value.trim().toLowerCase();
	const preset = presetFor(key) ?? presetFor(key.replace(/^(above|below)editor$/, "$1Editor"));
	return preset ? { ...preset } : null;
}

/** Persist both axes for a token; null when unknown, no write then. */
export function setDialog(value: string, path = configPath()): DialogConfig | null {
	const preset = parseDialogPreset(value);
	if (!preset) return null;
	return updateConfig((config) => {
		config.dialog = preset;
	}, path).dialog;
}

/** Visible width ignoring ANSI colour/escape sequences. */
export function visibleWidth(text: string): number {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes are the target
	return text.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_G[^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
		.length;
}

function padTo(line: string, width: number): string {
	return line + " ".repeat(Math.max(0, width - visibleWidth(line)));
}

/** Zip two pre-rendered columns into one row per line. */
export function joinSideBySide(leftLines: string[], rightLines: string[]): string[] {
	const leftWidth = Math.max(0, ...leftLines.map(visibleWidth));
	const rows = Math.max(leftLines.length, rightLines.length);
	const joined: string[] = [];
	for (let i = 0; i < rows; i++) {
		const left = leftLines[i] ?? "";
		const right = rightLines[i];
		joined.push(right === undefined ? padTo(left, leftWidth).trimEnd() : `${padTo(left, leftWidth)}  ${right}`);
	}
	return joined;
}

/** Order pet art and status lines for `position`. */
export function orderPetLines(petLines: string[], statusLines: string[], position: DialogPosition): string[] {
	switch (position) {
		case "above":
			return [...statusLines, ...petLines];
		case "left":
			return joinSideBySide(statusLines, petLines);
		case "right":
			return joinSideBySide(petLines, statusLines);
		default: // "below": today's order
			return [...petLines, ...statusLines];
	}
}
