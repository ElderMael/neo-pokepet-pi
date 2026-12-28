import {
	type Component,
	Container,
	getCapabilities,
	Image,
	type ImageProtocol,
	setCapabilities,
	type TerminalCapabilities,
	Text,
} from "@earendil-works/pi-tui";
import { clampZoom } from "./config.ts";
import { type DialogPosition, visibleWidth } from "./dialog.ts";
import type { NativePetdexFrame } from "./petdex-native-renderer.ts";
import type { RenderSize } from "./petdex-renderer.ts";

export interface NativeImageBudget {
	maxWidthCells: number;
	maxHeightCells: number;
}

export interface NativePetWidgetOptions {
	frame: NativePetdexFrame;
	imageId: number;
	size: RenderSize;
	statusLines: string[];
	meterLine?: string;
	/** S6 overflow rows; defaults to `[meterLine]`. */
	meterLines?: string[];
	terminalRows?: number;
	/** Zoom multiplier on the preset; defaults to 1.0 (v0.2.10). */
	zoom?: number;
	/** `above` stacks status first; `left`/`right` sit beside the image
	 *  on kitty terminals (iTerm2 falls back to `below`). */
	position?: DialogPosition;
}

export interface TextPetWidgetOptions {
	lines: string[];
}

export function supportsNativeImagePets(protocol: ImageProtocol = getCapabilities().images): boolean {
	return protocol === "kitty" || protocol === "iterm2";
}

/**
 * Whether the terminal can show the ANSI half-block sprite, which needs 24-bit
 * color. False on e.g. macOS Terminal.app (256-color), where we fall back to the
 * ASCII roster pet instead of emitting garbled truecolor escapes.
 */
export function supportsTrueColorPets(): boolean {
	return getCapabilities().trueColor === true;
}

export function setNativeImageCapabilitiesForTests(caps: TerminalCapabilities): void {
	setCapabilities(caps);
}

export function nativeImageBudget(
	size: RenderSize,
	terminalRows = process.stdout.rows || 24,
	zoom = 1.0,
): NativeImageBudget {
	const statusRows = 2;
	const freeRows = Math.max(3, terminalRows - statusRows - 4);
	// Keep the in-terminal pet tiny (~2.5-3 rows tall) so it doesn't dominate.
	// Preset dimensions × zoom; zoom 1.0 is exactly v0.2.10.
	const z = clampZoom(zoom);
	const preferredRows = Math.round((size === "large" ? 6 : 3) * z);
	const preferredColumns = Math.round((size === "large" ? 18 : 10) * z);
	return {
		maxWidthCells: preferredColumns,
		maxHeightCells: Math.max(2, Math.min(preferredRows, freeRows)),
	};
}

export function buildNativePetWidget(options: NativePetWidgetOptions): Component {
	const budget = nativeImageBudget(options.size, options.terminalRows, options.zoom ?? 1.0);
	const widget = new Container();
	const image = new Image(
		options.frame.base64,
		"image/png",
		{ fallbackColor: (text) => text },
		{
			...budget,
			filename: options.frame.filename,
			imageId: options.imageId,
		},
		{ widthPx: options.frame.width, heightPx: options.frame.height },
	);
	const status = [
		...options.statusLines,
		...(options.meterLines ?? (options.meterLine ? [options.meterLine] : [])),
	].map((line) => new Text(line, 1, 0));
	// Kitty only: zip the image sequence and status lines on one row
	// (iTerm2 draws on the last row, so `left`/`right` fall back below).
	if ((options.position === "left" || options.position === "right") && getCapabilities().images === "kitty")
		return new SideBySide(image, status, options.position, budget);
	if (options.position === "above") for (const line of status) widget.addChild(line);
	widget.addChild(image);
	if (options.position !== "above") for (const line of status) widget.addChild(line);
	return widget;
}

/** Kitty side-by-side: the image sequence (C=1, cursor stays) then a
 *  cursor-right past the image, so status lines share the image's rows.
 *  `left` pads the text and draws the sequence after it instead. */
class SideBySide implements Component {
	constructor(
		private image: Image,
		private texts: Text[],
		private side: "left" | "right",
		private budget: NativeImageBudget,
	) {}
	invalidate(): void {
		this.image.invalidate();
		for (const text of this.texts) text.invalidate();
	}
	render(width: number): string[] {
		const imageLines = this.image.render(this.budget.maxWidthCells + 2);
		const columns = Number(/c=(\d+)/.exec(imageLines[0] ?? "")?.[1] ?? this.budget.maxWidthCells);
		// Text pads lines to the requested width, so trim the
		// padding before zipping: the block stays as wide as
		// the widest status line, not the whole terminal.
		const textWidth = Math.max(1, width - columns - 2);
		const textLines = this.texts.flatMap((text) => text.render(textWidth).map((line) => line.trimEnd()));
		const rows = Math.max(imageLines.length, textLines.length);
		const out: string[] = [];
		for (let i = 0; i < rows; i++) {
			if (this.side === "right") {
				out.push(`${imageLines[i] ?? ""}\x1b[${columns + 2}C${textLines[i] ?? ""}`);
			} else {
				// Contain the block: pad only to the widest status line,
				// not the full terminal width, so the image sits beside
				// the text instead of at the far right edge.
				const textColWidth = Math.max(0, ...textLines.map(visibleWidth));
				const text = textLines[i] ?? "";
				const pad = " ".repeat(Math.max(0, textColWidth - visibleWidth(text)));
				out.push(`${text}${pad}\x1b[2C${imageLines[i] ?? ""}`);
			}
		}
		return out;
	}
}

export function buildTextPetWidget(options: TextPetWidgetOptions): Component {
	const widget = new Container();
	for (const line of options.lines) widget.addChild(new Text(line, 1, 0));
	return widget;
}
