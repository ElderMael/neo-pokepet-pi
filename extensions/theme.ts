/**
 * Theme colour resolution for S2 bars.
 *
 * pi themes store `vars` as OKHSL strings and `colors` as aliases to var
 * names. This module resolves aliases, converts OKHSL/hex/256 colours to
 * RGB, and renders them as truecolor or 256-colour ANSI (truecolor only
 * when the terminal advertises it). Pure helpers take a theme object;
 * live lookup goes through `runtime.ctxRef.ui` (`getTheme`/`theme`).
 */

import { readFileSync, statSync } from "node:fs";
import { fgFrom256Index, fgFromRgb, NO_COLOR } from "./colors.ts";
import { runtime } from "./runtime.ts";

export interface Rgb {
	r: number;
	g: number;
	b: number;
}

export interface ThemeSource {
	name?: string;
	sourcePath?: string;
	vars?: Record<string, string>;
	colors?: Record<string, string>;
}

const clamp255 = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
	const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
	const m_ = L - 0.1055613458 * a - 0.0638541725 * b;
	const s_ = L - 0.0894842208 * a - 1.2914852408 * b;
	return [l_ ** 3, m_ ** 3, s_ ** 3];
}

function gammaEncode(v: number): number {
	return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055;
}

function linearToRgb(linear: [number, number, number]): Rgb {
	const [l, m, s] = linear;
	return {
		r: clamp255(gammaEncode(4.0767416621 * l - 3.3077115913 * m + 0.2360832609 * s) * 255),
		g: clamp255(gammaEncode(-1.2684380046 * l + 4.1655207679 * m - 0.9462230527 * s) * 255),
		b: clamp255(gammaEncode(-0.0041960778 * l - 0.7034186147 * m + 3.27 * s) * 255),
	};
}

function inGamut(L: number, a: number, b: number): boolean {
	const [l, m, s] = oklabToLinear(L, a, b);
	const rgb = [
		4.0767416621 * l - 3.3077115913 * m + 0.2360832609 * s,
		-1.2684380046 * l + 4.1655207679 * m - 0.9462230527 * s,
		-0.0041960778 * l - 0.7034186147 * m + 3.27 * s,
	];
	return rgb.every((v) => v >= -1e-9 && v <= 1 + 1e-9);
}

/** OKHSL (hue deg, saturation %, lightness %) -> RGB. Lightness is OKLab L. */
export function okhslToRgb(h: number, s: number, l: number): Rgb {
	const hue = (((Number.isFinite(h) ? h : 0) % 360) + 360) % 360;
	const sat = Math.max(0, Math.min(100, Number.isFinite(s) ? s : 0)) / 100;
	const L = Math.max(0, Math.min(100, Number.isFinite(l) ? l : 0)) / 100;
	const rad = (hue * Math.PI) / 180;
	// Saturation is relative to the largest chroma at this lightness
	// that stays in sRGB for this hue (OKHSL definition).
	let lo = 0;
	let hi = 0.5;
	for (let i = 0; i < 32; i++) {
		const mid = (lo + hi) / 2;
		if (inGamut(L, mid * Math.cos(rad), mid * Math.sin(rad))) lo = mid;
		else hi = mid;
	}
	return linearToRgb(oklabToLinear(L, sat * lo * Math.cos(rad), sat * lo * Math.sin(rad)));
}

export function hexToRgb(hex: string): Rgb | undefined {
	if (typeof hex !== "string") return undefined;
	const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
	if (!m) return undefined;
	let digits = m[1]!;
	if (digits.length === 3)
		digits = digits
			.split("")
			.map((d) => d + d)
			.join("");
	return {
		r: Number.parseInt(digits.slice(0, 2), 16),
		g: Number.parseInt(digits.slice(2, 4), 16),
		b: Number.parseInt(digits.slice(4, 6), 16),
	};
}

/** Parse `okhsl(H S% L%)` (also space/comma separators, % optional). */
export function parseOkhsl(value: string): Rgb | undefined {
	if (typeof value !== "string") return undefined;
	const m = /^okhsl\(\s*([^)]+?)\s*\)$/i.exec(value.trim());
	if (!m) return undefined;
	const parts = m[1]!.replace(/,/g, " ").split(/\s+/).filter(Boolean);
	if (parts.length !== 3) return undefined;
	const nums = parts.map((p) => Number.parseFloat(p.replace("%", "")));
	if (nums.some((n) => !Number.isFinite(n))) return undefined;
	return okhslToRgb(nums[0]!, nums[1]!, nums[2]!);
}

/** xterm 256-colour index -> RGB (0-15 system colours approximated). */
export function indexToRgb(index: number): Rgb {
	const clamped = Number.isFinite(index) ? Math.max(0, Math.min(255, Math.trunc(index))) : 0;
	if (clamped < 16) {
		const table: Rgb[] = [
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
		return table[clamped]!;
	}
	if (clamped >= 232) {
		const v = 8 + 10 * (clamped - 232);
		return { r: v, g: v, b: v };
	}
	const n = clamped - 16;
	return { r: (Math.floor(n / 36) % 6) * 51, g: (Math.floor(n / 6) % 6) * 51, b: (n % 6) * 51 };
}

/** Resolve a `colors` alias chain into the raw `vars` value. */
export function resolveThemeVar(theme: ThemeSource | undefined, name: string): string | undefined {
	if (!theme || typeof name !== "string" || !name) return undefined;
	const seen = new Set<string>();
	let current = name;
	while (current && !seen.has(current)) {
		seen.add(current);
		const raw = theme.vars?.[current];
		if (typeof raw === "string") return raw;
		const alias = theme.colors?.[current];
		if (typeof alias !== "string" || alias === current) return undefined;
		current = alias;
	}
	return undefined;
}

/**
 * Resolve any bar colour form to RGB: 256 number, `"256:214"`,
 * `"214"`, hex, OKHSL, or a theme-var / `colors` alias name.
 */
export function resolveColor(value: string | number, theme?: ThemeSource): Rgb | undefined {
	if (typeof value !== "string" && typeof value !== "number") return undefined;
	if (typeof value === "number")
		return Number.isInteger(value) && value >= 0 && value <= 255 ? indexToRgb(value) : undefined;
	const trimmed = value.trim();
	if (/^256:(\d+)$/.test(trimmed)) {
		const n = Number(trimmed.slice(4));
		return n >= 0 && n <= 255 ? indexToRgb(n) : undefined;
	}
	if (/^\d+$/.test(trimmed)) {
		const n = Number(trimmed);
		return n >= 0 && n <= 255 ? indexToRgb(n) : undefined;
	}
	const hex = hexToRgb(trimmed);
	if (hex) return hex;
	const okhsl = parseOkhsl(trimmed);
	if (okhsl) return okhsl;
	if (theme) {
		const raw = resolveThemeVar(theme, trimmed);
		if (raw) return parseOkhsl(raw) ?? hexToRgb(raw);
	}
	return undefined;
}

export function supportsTruecolor(env: NodeJS.ProcessEnv = process.env): boolean {
	const ct = (env.COLORTERM ?? "").toLowerCase();
	if (ct === "truecolor" || ct === "24bit") return true;
	const term = env.TERM ?? "";
	if (term.includes("truecolor") || term.includes("24bit")) return true;
	return ["kitty", "wezterm", "ghostty", "alacritty", "rio", "vscode", "iterm"].some((t) =>
		term.toLowerCase().includes(t),
	);
}

export function colorMode(env: NodeJS.ProcessEnv = process.env): "truecolor" | "256color" {
	return supportsTruecolor(env) ? "truecolor" : "256color";
}

/** Foreground prefix for a resolved bar colour value. */
export function barColorAnsi(
	value: string | number,
	theme: ThemeSource | undefined,
	env: NodeJS.ProcessEnv = process.env,
): string {
	if (NO_COLOR) return "";
	const rgb = resolveColor(value, theme);
	if (!rgb) return "";
	return colorMode(env) === "truecolor" ? fgFromRgb(rgb, true) : fgFrom256Index(rgb);
}

/** Wrap text in a resolved bar colour (truecolor when supported, else 256). */
export function colorizeValue(
	value: string | number,
	theme: ThemeSource | undefined,
	text: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	const prefix = barColorAnsi(value, theme, env);
	return prefix ? `${prefix}${text}\x1b[0m` : text;
}

export function fgFromRgbAnsi(rgb: Rgb, env: NodeJS.ProcessEnv = process.env): string {
	return NO_COLOR ? "" : fgFromRgb(rgb, colorMode(env) === "truecolor");
}

export const MAX_THEME_BYTES = 1024 * 1024;
export const MAX_THEME_ENTRIES = 256;
export const MAX_THEME_VALUE_LENGTH = 512;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keep only string-valued entries, capped; non-objects become undefined. */
function validateStringRecord(v: unknown): Record<string, string> | undefined {
	if (!isRecord(v)) return undefined;
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(v).slice(0, MAX_THEME_ENTRIES)) {
		if (key.length <= 64 && typeof value === "string" && value.length <= MAX_THEME_VALUE_LENGTH) out[key] = value;
	}
	return out;
}

const themeFileCache = new Map<string, { mtimeMs: number; size: number; ino: number; theme: ThemeSource }>();
const resolveLiveThemeCache = new Map<
	string,
	{ sourcePath: string; mtimeMs: number; size: number; ino: number; theme: ThemeSource }
>();

export function clearThemeCache(): void {
	themeFileCache.clear();
	resolveLiveThemeCache.clear();
}

/** Load a pi theme JSON file, cached by path + mtime/size/ino, cloned on return. */
export function loadThemeFile(path: string): ThemeSource | undefined {
	try {
		const stat = statSync(path);
		if (stat.size > MAX_THEME_BYTES) {
			themeFileCache.delete(path);
			return undefined;
		}
		const cached = themeFileCache.get(path);
		if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.ino === stat.ino)
			return structuredClone(cached.theme);
		const buffer = readFileSync(path);
		if (buffer.length > MAX_THEME_BYTES) {
			themeFileCache.delete(path);
			return undefined;
		}
		const parsed: unknown = JSON.parse(buffer.toString("utf8"));
		if (!isRecord(parsed)) return undefined;
		const theme: ThemeSource = {
			name: typeof parsed.name === "string" && parsed.name.length <= 64 ? parsed.name : undefined,
			sourcePath: path,
			vars: validateStringRecord(parsed.vars),
			colors: validateStringRecord(parsed.colors),
		};
		themeFileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino, theme });
		return structuredClone(theme);
	} catch {
		themeFileCache.delete(path);
		return undefined;
	}
}

/** Live theme: `getTheme(name)` / current `ui.theme` only, cached by name + file mtime. */
export function resolveLiveTheme(name = "live"): ThemeSource | undefined {
	const ui = runtime.ctxRef?.ui as
		| {
				getTheme?: (n: string) => { name?: string; sourcePath?: string } | undefined;
				getAllThemes?: () => { name?: string; path?: string }[];
				theme?: { name?: string; sourcePath?: string };
		  }
		| undefined;
	if (!ui || typeof ui !== "object") return undefined;
	try {
		const requested = typeof name === "string" && name.length > 0 ? name : "live";
		const wanted = requested === "live" ? (typeof ui.theme?.name === "string" ? ui.theme.name : undefined) : requested;
		let sourcePath: string | undefined;
		if (wanted && typeof ui.getTheme === "function") {
			const found = ui.getTheme(wanted);
			if (found && typeof found.sourcePath === "string") sourcePath = found.sourcePath;
		}
		if (!sourcePath && requested === "live" && typeof ui.theme?.sourcePath === "string")
			sourcePath = ui.theme.sourcePath;
		if (!sourcePath && wanted && typeof ui.getAllThemes === "function") {
			for (const entry of ui.getAllThemes() ?? []) {
				if (entry && typeof entry === "object" && typeof entry.path === "string" && entry.name === wanted) {
					sourcePath = entry.path;
					break;
				}
			}
		}
		if (!sourcePath) return undefined;
		let stat: ReturnType<typeof statSync>;
		try {
			stat = statSync(sourcePath);
		} catch {
			return loadThemeFile(sourcePath);
		}
		const cached = resolveLiveThemeCache.get(requested);
		if (
			cached &&
			cached.sourcePath === sourcePath &&
			cached.mtimeMs === stat.mtimeMs &&
			cached.size === stat.size &&
			cached.ino === stat.ino
		)
			return structuredClone(cached.theme);
		const theme = loadThemeFile(sourcePath);
		if (theme)
			resolveLiveThemeCache.set(requested, {
				sourcePath,
				mtimeMs: stat.mtimeMs,
				size: stat.size,
				ino: stat.ino,
				theme,
			});
		return theme;
	} catch {
		return undefined;
	}
}
