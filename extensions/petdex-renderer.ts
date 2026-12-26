/**
 * Converts Petdex sprite sheets into terminal pixel frames.
 *
 * The renderer uses ANSI truecolor half-blocks: the top source pixel becomes
 * the foreground colour of "▀", and the bottom source pixel becomes the
 * background colour. Transparent pixels are left as spaces.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { clampZoom, MAX_ZOOM, MIN_ZOOM } from "./config.ts";
import type { Intent } from "./content.ts";
import type { Mood } from "./mons.ts";
import type { PetdexPet } from "./petdex.ts";
import {
	hashAtlas,
	iterateAtlasFrames,
	PETDEX_FRAME_COUNTS,
	PETDEX_STATES,
	type PetdexState,
	selectPetdexStateForFrame,
	validateAtlasDimensions,
} from "./petdex-atlas.ts";

export {
	PETDEX_ATLAS_COLS,
	PETDEX_ATLAS_ROWS,
	PETDEX_FRAME_COUNTS,
	PETDEX_STATES,
	selectPetdexState,
	selectPetdexStateForFrame,
} from "./petdex-atlas.ts";

export type { PetdexState };
export type RenderSize = "small" | "large";
export interface RenderedPet {
	slug: string;
	displayName: string;
	size: RenderSize;
	maxColumns: number;
	maxRows: number;
	/** Zoom the render was made at; part of the cache key. */
	zoom: number;
	frames: Record<PetdexState, string[][]>;
}
const CACHE_DIR = join(homedir(), ".pi", "agent", "pokepet-cache", "petdex");
const PRUNE_INTERVAL_MS = 60_000;
const lastPruneAt = new Map<string, number>();
export function pruneCacheDir(dir: string, maxAgeMs = 7 * 86_400_000, maxEntries = 200, now = Date.now()): void {
	// Timestamp-guard: each cache dir is walked at most once per minute,
	// however often a write calls this; the walk itself is O(cache).
	if (now - (lastPruneAt.get(dir) ?? -Infinity) < PRUNE_INTERVAL_MS) return;
	try {
		const files: { path: string; mtime: number }[] = [];
		const walk = (d: string): void => {
			for (const entry of readdirSync(d, { withFileTypes: true })) {
				const full = join(d, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (entry.isFile()) files.push({ path: full, mtime: statSync(full).mtimeMs });
			}
		};
		walk(dir);
		const fresh = files.filter((f) => now - f.mtime <= maxAgeMs);
		for (const f of files) if (now - f.mtime > maxAgeMs) unlinkSync(f.path);
		if (fresh.length > maxEntries) {
			fresh.sort((a, b) => a.mtime - b.mtime);
			for (const f of fresh.slice(0, fresh.length - maxEntries)) unlinkSync(f.path);
		}
	} catch {
		/* best-effort: failed walk, so retry next call */
		return;
	}
	lastPruneAt.set(dir, now);
}
const RESET = "\x1b[0m";
const ESC = String.fromCharCode(27);
// Hoisted: compiled once, not per call.
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
const TRAILING_RESET_PATTERN = new RegExp(`\\s+${ESC}\\[0m$`);
const ALPHA_THRESHOLD = 16;

export function getRenderedPetFrame(rendered: RenderedPet, mood: Mood, idx: number, intent?: Intent): string[] {
	// working uses rows 1-2 (runRight/runLeft), alternating by idx, agreeing
	// with the Electron renderer's direction-aware working rows.
	const state = selectPetdexStateForFrame(mood, idx, intent);
	const frames = rendered.frames[state] ?? rendered.frames.idle;
	return frames[idx % frames.length] ?? frames[0] ?? [];
}

function fg(r: number, g: number, b: number): string {
	return `\x1b[38;2;${r};${g};${b}m`;
}

function bg(r: number, g: number, b: number): string {
	return `\x1b[48;2;${r};${g};${b}m`;
}

export function renderRgbaToAnsiLines(data: Buffer, width: number, height: number): string[] {
	const lines: string[] = [];
	const evenHeight = height % 2 === 0 ? height : height - 1;

	for (let y = 0; y < evenHeight; y += 2) {
		let line = "";
		for (let x = 0; x < width; x++) {
			// Read RGBA bytes directly: no per-pixel object allocation.
			const top = (y * width + x) * 4;
			const bottom = top + width * 4;
			const topOn = (data[top + 3] ?? 0) >= ALPHA_THRESHOLD;
			const bottomOn = (data[bottom + 3] ?? 0) >= ALPHA_THRESHOLD;

			if (topOn && bottomOn) {
				line += `${fg(data[top] ?? 0, data[top + 1] ?? 0, data[top + 2] ?? 0)}${bg(data[bottom] ?? 0, data[bottom + 1] ?? 0, data[bottom + 2] ?? 0)}▀`;
			} else if (topOn) {
				line += `${fg(data[top] ?? 0, data[top + 1] ?? 0, data[top + 2] ?? 0)}▀`;
			} else if (bottomOn) {
				line += `${fg(data[bottom] ?? 0, data[bottom + 1] ?? 0, data[bottom + 2] ?? 0)}▄`;
			} else {
				line += " ";
			}
		}
		lines.push(`${line}${RESET}`);
	}

	return trimTransparentMargins(lines);
}

function trimTransparentMargins(lines: string[]): string[] {
	const useful = lines.map((line) => line.replace(ANSI_PATTERN, ""));
	const first = useful.findIndex((line) => line.trim().length > 0);
	const last = useful.findLastIndex((line) => line.trim().length > 0);
	if (first === -1 || last === -1) return [];
	return lines.slice(first, last + 1).map((line) => line.replace(TRAILING_RESET_PATTERN, RESET));
}

export function stripAnsi(text: string): string {
	// CSI, OSC (BEL or ST terminator, incl. OSC 8), and kitty graphics (BEL or ST).
	// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are the target
	return text.replace(/\x1b\[[0-9;]*m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_G[^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
}

export function visibleWidth(text: string): number {
	return stripAnsi(text).length;
}

export function targetWidth(size: RenderSize, maxColumns: number, zoom = 1.0): number {
	// Preset width × zoom; zoom 1.0 is exactly v0.2.10 (26 / 40).
	const desired = Math.round((size === "large" ? 40 : 26) * clampZoom(zoom));
	return Math.max(12, Math.min(desired, maxColumns));
}

export function maxRowsForSize(size: RenderSize, zoom = 1.0): number {
	// Preset rows × zoom; zoom 1.0 is exactly v0.2.10 (5 / 7).
	return Math.max(2, Math.round((size === "large" ? 7 : 5) * clampZoom(zoom)));
}

function targetDimensions(
	size: RenderSize,
	maxColumns: number,
	frameWidth: number,
	frameHeight: number,
	maxRows: number,
	zoom = 1.0,
): { width: number; height: number } {
	const maxWidth = targetWidth(size, maxColumns, zoom);
	const maxHeight = Math.max(2, maxRows * 2);
	const scale = Math.min(maxWidth / frameWidth, maxHeight / frameHeight);
	const horizontalBoost = size === "large" ? 1.45 : 1.35;
	const width = Math.max(8, Math.min(maxWidth, Math.round(frameWidth * scale * horizontalBoost)));
	const rawHeight = Math.max(2, Math.min(maxHeight, Math.round(frameHeight * scale)));
	const height = rawHeight % 2 === 0 ? rawHeight : rawHeight - 1;
	return { width, height };
}

function hashFor(buffer: Buffer, size: RenderSize, maxColumns: number, maxRows: number, zoom = 1.0): string {
	// Zoom is a hash part: same preset at a new zoom is a new cache entry.
	return hashAtlas(buffer, size, maxColumns, maxRows, clampZoom(zoom));
}

function cachePath(slug: string, hash: string): string {
	return join(CACHE_DIR, slug, `${hash}.json`);
}

export interface PixelBounds {
	left: number;
	top: number;
	width: number;
	height: number;
}

export function visiblePixelBounds(
	data: Buffer,
	width: number,
	height: number,
	padding = 0,
	offsetLeft = 0,
	offsetTop = 0,
	regionWidth = width,
	regionHeight = height,
): PixelBounds {
	let minX = offsetLeft + regionWidth;
	let minY = offsetTop + regionHeight;
	let maxX = -1;
	let maxY = -1;

	for (let y = offsetTop; y < offsetTop + regionHeight; y++) {
		for (let x = offsetLeft; x < offsetLeft + regionWidth; x++) {
			const a = data[(y * width + x) * 4 + 3] ?? 0;
			if (a < ALPHA_THRESHOLD) continue;
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			maxX = Math.max(maxX, x);
			maxY = Math.max(maxY, y);
		}
	}

	if (maxX === -1 || maxY === -1) return { left: 0, top: 0, width: regionWidth, height: regionHeight };

	const left = Math.max(offsetLeft, minX - padding) - offsetLeft;
	const top = Math.max(offsetTop, minY - padding) - offsetTop;
	const right = Math.min(offsetLeft + regionWidth - 1, maxX + padding) - offsetLeft;
	const bottom = Math.min(offsetTop + regionHeight - 1, maxY + padding) - offsetTop;

	return {
		left,
		top,
		width: right - left + 1,
		height: bottom - top + 1,
	};
}

/** Copy a rectangle out of a decoded RGBA sheet; no re-decode. */
function sliceRaw(
	data: Buffer,
	width: number,
	left: number,
	top: number,
	cropWidth: number,
	cropHeight: number,
): Buffer {
	const out = Buffer.alloc(cropWidth * cropHeight * 4);
	for (let y = 0; y < cropHeight; y++) {
		const src = ((top + y) * width + left) * 4;
		data.copy(out, y * cropWidth * 4, src, src + cropWidth * 4);
	}
	return out;
}

/** Disk-cache bounds: widgetColumns() caps at 72; maxRowsForSize() caps at 14. */
export const MAX_CACHED_COLUMNS = 72;
export const MAX_CACHED_ROWS = 14;

export function readCachedPet(path: string): RenderedPet | undefined {
	try {
		if (!existsSync(path)) return undefined;
		const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		const p = parsed as Record<string, unknown>;
		if (typeof p.slug !== "string" || typeof p.displayName !== "string") return undefined;
		if (p.size !== "small" && p.size !== "large") return undefined;
		if (
			typeof p.maxColumns !== "number" ||
			!Number.isInteger(p.maxColumns) ||
			p.maxColumns < 12 ||
			p.maxColumns > MAX_CACHED_COLUMNS
		)
			return undefined;
		if (typeof p.maxRows !== "number" || !Number.isInteger(p.maxRows) || p.maxRows < 2 || p.maxRows > MAX_CACHED_ROWS)
			return undefined;
		if (
			typeof p.zoom !== "number" ||
			!Number.isFinite(p.zoom) ||
			p.zoom < MIN_ZOOM ||
			p.zoom > MAX_ZOOM ||
			Math.abs(p.zoom * 10 - Math.round(p.zoom * 10)) >= 1e-9
		)
			return undefined;
		if (!p.frames || typeof p.frames !== "object" || Array.isArray(p.frames)) return undefined;
		const frames = p.frames as Record<string, unknown>;
		for (const state of PETDEX_STATES) {
			const lines = frames[state];
			if (!Array.isArray(lines) || lines.length > PETDEX_FRAME_COUNTS[state]) return undefined;
			for (const frame of lines) {
				if (!Array.isArray(frame) || frame.length > p.maxRows || !frame.every((l) => typeof l === "string"))
					return undefined;
			}
		}
		for (const key of Object.keys(frames)) if (!PETDEX_STATES.includes(key as never)) return undefined;
		return parsed as RenderedPet;
	} catch {
		return undefined;
	}
}

function writeCachedPet(path: string, rendered: RenderedPet): void {
	try {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify(rendered));
		pruneCacheDir(CACHE_DIR);
	} catch {
		/* cache is best-effort */
	}
}

export async function renderPetdexPet(pet: PetdexPet, size: RenderSize, zoom = 1.0): Promise<RenderedPet> {
	return renderPetdexPetForColumns(pet, size, 72, undefined, zoom);
}

export async function renderPetdexPetForColumns(
	pet: PetdexPet,
	size: RenderSize,
	maxColumns: number,
	maxRows?: number,
	zoom = 1.0,
): Promise<RenderedPet> {
	const safeZoom = clampZoom(zoom);
	const safeMaxColumns = Math.max(12, Math.floor(maxColumns));
	// Default rows follow the preset × zoom; an explicit maxRows still wins.
	const safeMaxRows = Math.max(2, Math.floor(maxRows ?? maxRowsForSize(size, safeZoom)));
	const buffer = readFileSync(pet.spritesheetPath);
	const hash = hashFor(buffer, size, safeMaxColumns, safeMaxRows, safeZoom);
	const path = cachePath(pet.slug, hash);
	const cached = readCachedPet(path);
	if (cached) return cached;

	// Decode the sheet once to raw RGBA; every frame below slices this buffer.
	const decoded = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const { frameWidth, frameHeight } = validateAtlasDimensions(decoded.info.width, decoded.info.height);
	const frames = {} as Record<PetdexState, string[][]>;
	for (const state of PETDEX_STATES) frames[state] = [];

	for (const frame of iterateAtlasFrames(frameWidth, frameHeight)) {
		const state = frame.state;
		const padding = Math.max(2, Math.round(Math.min(frameWidth, frameHeight) * 0.04));
		// Bounds directly from decoded, offset by the frame: one slice below.
		const bounds = visiblePixelBounds(
			decoded.data,
			decoded.info.width,
			decoded.info.height,
			padding,
			frame.left,
			frame.top,
			frameWidth,
			frameHeight,
		);
		const target = targetDimensions(size, safeMaxColumns, bounds.width, bounds.height, safeMaxRows, safeZoom);
		const cropped = sliceRaw(
			decoded.data,
			decoded.info.width,
			frame.left + bounds.left,
			frame.top + bounds.top,
			bounds.width,
			bounds.height,
		);
		const raw = await sharp(cropped, { raw: { width: bounds.width, height: bounds.height, channels: 4 } })
			.resize({
				width: target.width,
				height: target.height,
				fit: "contain",
				kernel: sharp.kernel.nearest,
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			})
			.ensureAlpha()
			.raw()
			.toBuffer({ resolveWithObject: true });
		frames[state].push(renderRgbaToAnsiLines(raw.data, raw.info.width, raw.info.height));
	}

	const rendered: RenderedPet = {
		slug: pet.slug,
		displayName: pet.metadata.displayName,
		size,
		maxColumns: safeMaxColumns,
		maxRows: safeMaxRows,
		zoom: safeZoom,
		frames,
	};
	writeCachedPet(path, rendered);
	return rendered;
}
