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
import type { DialogPosition } from "./dialog.ts";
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
	/** `above` stacks status first; `left`/`right` fall back to `below` (no native row). */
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
	// `above` puts status first; `below` and the documented
	// native `left`/`right` fallback keep status after the image.
	if (options.position === "above") for (const line of status) widget.addChild(line);
	widget.addChild(image);
	if (options.position !== "above") for (const line of status) widget.addChild(line);
	return widget;
}

export function buildTextPetWidget(options: TextPetWidgetOptions): Component {
	const widget = new Container();
	for (const line of options.lines) widget.addChild(new Text(line, 1, 0));
	return widget;
}
