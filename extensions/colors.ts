/**
 * 256-color ANSI helpers (honors NO_COLOR). Safe in Terminal.app and Warp.
 */

export const NO_COLOR = Boolean(process.env.NO_COLOR);

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";

export interface Rgb {
	r: number;
	g: number;
	b: number;
}

const clampChannel = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0);
const clampIndex = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.trunc(v))) : 0);

/** Clamp an RGB value to finite 0-255 channels. */
export function clampRgb(rgb: Rgb): Rgb {
	return { r: clampChannel(rgb.r), g: clampChannel(rgb.g), b: clampChannel(rgb.b) };
}

/** Strip control chars (0x00-0x1f, 0x7f) from a glyph, falling back when empty. */
export function sanitizeGlyph(glyph: unknown, fallback: string): string {
	if (typeof glyph !== "string") return fallback;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control chars are the target
	const clean = glyph.replace(/[\u0000-\u001f\u007f]/g, "");
	return clean || fallback;
}

/** Wrap text in a 256-color foreground code. */
export const c = (code: number, text: string): string =>
	NO_COLOR ? text : `\x1b[38;5;${clampIndex(code)}m${text}${RESET}`;

/** Dim text. */
export const dim = (text: string): string => (NO_COLOR ? text : `${DIM}${text}${RESET}`);

const SYSTEM_RGB: Rgb[] = [
	{ r: 0, g: 0, b: 0 },
	{ r: 205, g: 0, b: 0 },
	{ r: 0, g: 205, b: 0 },
	{ r: 205, g: 205, b: 0 },
	{ r: 0, g: 0, b: 238 },
	{ r: 205, g: 0, b: 205 },
	{ r: 0, g: 205, b: 205 },
	{ r: 229, g: 229, b: 229 },
	{ r: 127, g: 127, b: 127 },
	{ r: 250, g: 0, b: 0 },
	{ r: 0, g: 250, b: 0 },
	{ r: 250, g: 250, b: 0 },
	{ r: 92, g: 92, b: 250 },
	{ r: 250, g: 0, b: 250 },
	{ r: 0, g: 250, b: 250 },
	{ r: 250, g: 250, b: 250 },
];

/** Nearest xterm 256 index for an RGB value (system 0-15, cube, gray ramp). */
export function rgbTo256(rgb: Rgb): number {
	const { r, g, b } = clampRgb(rgb);
	const to6 = (v: number): number => Math.round((v / 255) * 5);
	// Gray ramp: values 8, 18, ..., 238 (divisor 10).
	const grayStep = Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10)));
	const candidates: { index: number; rgb: Rgb }[] = SYSTEM_RGB.map((sys, index) => ({ index, rgb: sys }));
	candidates.push({
		index: 16 + 36 * to6(r) + 6 * to6(g) + to6(b),
		rgb: { r: to6(r) * 51, g: to6(g) * 51, b: to6(b) * 51 },
	});
	const grayVal = 8 + 10 * grayStep;
	candidates.push({ index: 232 + grayStep, rgb: { r: grayVal, g: grayVal, b: grayVal } });
	let best = candidates[0]!;
	let bestDist = (r - best.rgb.r) ** 2 + (g - best.rgb.g) ** 2 + (b - best.rgb.b) ** 2;
	for (const candidate of candidates.slice(1)) {
		const dist = (r - candidate.rgb.r) ** 2 + (g - candidate.rgb.g) ** 2 + (b - candidate.rgb.b) ** 2;
		if (dist < bestDist) {
			best = candidate;
			bestDist = dist;
		}
	}
	return best.index;
}

/** Truecolor foreground prefix (empty under NO_COLOR). */
export function fgTruecolorPrefix(rgb: Rgb): string {
	const { r, g, b } = clampRgb(rgb);
	return NO_COLOR ? "" : `\x1b[38;2;${r};${g};${b}m`;
}

/** 256-color foreground prefix (empty under NO_COLOR). */
export function fg256Prefix(code: number): string {
	return NO_COLOR ? "" : `\x1b[38;5;${clampIndex(code)}m`;
}

/** Foreground prefix for an RGB value, truecolor or 256. */
export function fgFromRgb(rgb: Rgb, truecolor: boolean): string {
	return truecolor ? fgTruecolorPrefix(rgb) : fg256Prefix(rgbTo256(rgb));
}

/** Foreground prefix for an RGB value in 256 mode. */
export function fgFrom256Index(rgb: Rgb): string {
	return fg256Prefix(rgbTo256(rgb));
}

/** Progress bar from a 0-100 percentage, glyphs default to v0.2.10. Cells cap at 1-48. */
export function bar(
	pct: number,
	cells = 4,
	glyphs: { filled: string; empty: string } = { filled: "▓", empty: "░" },
): string {
	const count = Number.isFinite(cells) ? Math.max(1, Math.min(48, Math.trunc(cells))) : 4;
	const clampedPct = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
	const filled = Math.max(0, Math.min(count, Math.round((clampedPct / 100) * count)));
	return sanitizeGlyph(glyphs?.filled, "▓").repeat(filled) + sanitizeGlyph(glyphs?.empty, "░").repeat(count - filled);
}

/** Reduced-motion: env opt-in (Electron also honours prefers-reduced-motion). */
export function isReducedMotion(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.PI_POKEPET_REDUCED_MOTION === "1" || env.PI_POKEPET_REDUCED_MOTION === "true";
}
