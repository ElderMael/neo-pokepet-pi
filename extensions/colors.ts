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

/** Wrap text in a 256-color foreground code. */
export const c = (code: number, text: string): string => (NO_COLOR ? text : `\x1b[38;5;${code}m${text}${RESET}`);

/** Dim text. */
export const dim = (text: string): string => (NO_COLOR ? text : `${DIM}${text}${RESET}`);

/** Nearest xterm 256 index for an RGB value. */
export function rgbTo256({ r, g, b }: Rgb): number {
	const to6 = (v: number): number => Math.round((v / 255) * 5);
	const cube = 16 + 36 * to6(r) + 6 * to6(g) + to6(b);
	const grayIdx = 232 + Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10.8333333)));
	const cubeRgb: Rgb = { r: to6(r) * 51, g: to6(g) * 51, b: to6(b) * 51 };
	const grayVal = 8 + 10 * Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10.8333333)));
	const dist = (a: Rgb, c2: Rgb): number => (a.r - c2.r) ** 2 + (a.g - c2.g) ** 2 + (a.b - c2.b) ** 2;
	return dist({ r, g, b }, cubeRgb) <= dist({ r, g, b }, { r: grayVal, g: grayVal, b: grayVal }) ? cube : grayIdx;
}

/** Truecolor foreground prefix (empty under NO_COLOR). */
export function fgTruecolorPrefix({ r, g, b }: Rgb): string {
	return NO_COLOR ? "" : `\x1b[38;2;${r};${g};${b}m`;
}

/** 256-color foreground prefix (empty under NO_COLOR). */
export function fg256Prefix(code: number): string {
	return NO_COLOR ? "" : `\x1b[38;5;${code}m`;
}

/** Foreground prefix for an RGB value, truecolor or 256. */
export function fgFromRgb(rgb: Rgb, truecolor: boolean): string {
	return truecolor ? fgTruecolorPrefix(rgb) : fg256Prefix(rgbTo256(rgb));
}

/** Foreground prefix for an RGB value in 256 mode. */
export function fgFrom256Index(rgb: Rgb): string {
	return fg256Prefix(rgbTo256(rgb));
}

/** Progress bar from a 0-100 percentage, glyphs default to v0.2.10. */
export function bar(
	pct: number,
	cells = 4,
	glyphs: { filled: string; empty: string } = { filled: "▓", empty: "░" },
): string {
	const count = Math.max(0, Math.trunc(cells));
	const filled = Math.max(0, Math.min(count, Math.round((pct / 100) * count)));
	return glyphs.filled.repeat(filled) + glyphs.empty.repeat(count - filled);
}

/** Reduced-motion: env opt-in (Electron also honours prefers-reduced-motion). */
export function isReducedMotion(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.PI_POKEPET_REDUCED_MOTION === "1" || env.PI_POKEPET_REDUCED_MOTION === "true";
}
