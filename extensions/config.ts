/**
 * User config: ~/.pi/agent/neopokepetpi.json.
 *
 * Precedence: argument > config > built-in default. Unknown keys are
 * ignored; an invalid value falls back per-field, never whole-file.
 * S1 wires `feed.amount`; S3 wires `messages.pets`; S5 wires
 * `zoom` (preset × zoom, `state.size` stays the preset).
 */

import { randomBytes } from "node:crypto";
import {
	closeSync,
	fsyncSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { MAX_WINDOW_MINUTES } from "./usage.ts";

export const CONFIG_FILENAME = "neopokepetpi.json";
export const DEFAULT_FEED_AMOUNT = 30;
export const MAX_CONFIG_BYTES = 1024 * 1024;
export const MAX_CELLS = 32;
export const MAX_GLYPH_LENGTH = 4;
export const MAX_MESSAGE_LENGTH = 200;
export const MAX_MESSAGES_PER_BUCKET = 20;
export const MAX_CUSTOM_BARS = 20;
export const MAX_MESSAGE_PACKS = 20;
export const MAX_LABEL_LENGTH = 64;

/** Finite-guard before clamp: non-finite falls back to the default. */
export function clampFeedAmount(amount: number): number {
	return Number.isFinite(amount) ? Math.max(0, Math.min(100, amount)) : DEFAULT_FEED_AMOUNT;
}

/** Full bar: a single feed maxes here. Energy past it is surge. */
export const ENERGY_BASE = 100;
/** Base plus surge: two full feeds (e.g. two Maximum Tomatoes). */
export const ENERGY_MAX = 200;

/** Resulting energy, clamped to 0–`ENERGY_MAX` (non-finite → 0). */
export function clampEnergy(energy: number): number {
	return Number.isFinite(energy) ? Math.max(0, Math.min(ENERGY_MAX, energy)) : 0;
}

/** Surge energy: the part past the full bar, 0 at or below `ENERGY_BASE`. */
export function surgeEnergy(energy: number): number {
	return Math.max(0, clampEnergy(energy) - ENERGY_BASE);
}

/** Golden surge cells for a bar whose `cells` cover `ENERGY_BASE`. */
export function surgeCells(energy: number, cells: number): number {
	const surge = surgeEnergy(energy);
	if (!surge || !Number.isFinite(cells) || cells <= 0) return 0;
	return Math.max(1, Math.round((surge / ENERGY_BASE) * cells));
}

/** Parse a single numeric /pet feed argument; null when non-numeric. */
export function parseFeedAmount(value: string): number | null {
	const trimmed = value.trim();
	if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
	const parsed = Number(trimmed);
	return Number.isFinite(parsed) ? parsed : null;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.0;
export const DEFAULT_ZOOM = 1.0;

/** Clamp to 0.5–2.0 and snap to the 0.1 step; non-finite falls back to 1.0. */
export function clampZoom(zoom: number): number {
	if (!Number.isFinite(zoom)) return DEFAULT_ZOOM;
	const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
	return Math.round(clamped * 10) / 10;
}

/** Parse a single numeric /pet zoom argument; null when non-numeric. */
export function parseZoom(value: string): number | null {
	const trimmed = value.trim();
	if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
	const parsed = Number(trimmed);
	return Number.isFinite(parsed) ? parsed : null;
}

/** Effective preset scale: `small` is 1×, `large` is 2×, times zoom. */
export function effectiveScale(size: "small" | "large", zoom = DEFAULT_ZOOM): number {
	return (size === "large" ? 2 : 1) * clampZoom(zoom);
}

/** ASCII large-art gate: large art iff preset × zoom ≥ 2. */
export function usesLargeArt(size: "small" | "large", zoom = DEFAULT_ZOOM): boolean {
	return effectiveScale(size, zoom) >= 2;
}

export interface FeedConfig {
	amount: number;
}

export interface BarsConfig {
	glyphs: { filled: string; empty: string };
	cells: { energy: number; h5: number; week: number };
	thresholds: { pct: number }[];
	/** Per-bar colour: theme-var name, hex, OKHSL, `"256:214"`/`"214"`, or a 256 number. */
	colors: Record<string, string | number>;
	/** `"live"` (current pi theme) or a theme name; config colours beat the theme. */
	theme: string;
	/** 5h/weekly bars: true, false, or "auto" (OAuth anthropic/openai-codex only). Energy always shows. */
	enabled?: "auto" | boolean;
}

export interface PetMessagePack {
	mood?: Record<string, string[]>;
	workingVoices?: string[];
	time?: Record<string, string[]>;
	/** Per intent: `run` (string or string[]), `ok`, `fail` arrays. */
	intent?: Record<string, Record<string, string[]>>;
}

export interface MessagesConfig {
	pets: Record<string, PetMessagePack>;
}

export interface DialogConfig {
	placement: "aboveEditor" | "belowEditor";
	position: "above" | "below" | "left" | "right";
}

export interface CustomBarConfig {
	id: string;
	label: string;
	source: string;
	/** Window override in minutes (ignored for `energy`); max 30 days. */
	window?: number;
	cap?: number;
	cells?: number;
	glyphs?: { filled: string; empty: string };
	thresholds?: { pct: number }[];
	visible?: boolean;
}

export interface PokepetConfig {
	feed: FeedConfig;
	bars: BarsConfig;
	messages: MessagesConfig;
	dialog: DialogConfig;
	zoom: number;
	customBars: CustomBarConfig[];
}

export function configPath(home = homedir()): string {
	return join(home, ".pi", "agent", CONFIG_FILENAME);
}

export function defaultConfig(): PokepetConfig {
	return {
		feed: { amount: DEFAULT_FEED_AMOUNT },
		bars: {
			glyphs: { filled: "▓", empty: "░" },
			cells: { energy: 4, h5: 6, week: 6 },
			thresholds: [{ pct: 70 }, { pct: 90 }],
			colors: { energy: "accent", h5: "accent", week: "accent" },
			theme: "live",
			enabled: "auto",
		},
		messages: { pets: {} },
		dialog: { placement: "belowEditor", position: "below" },
		zoom: DEFAULT_ZOOM,
		customBars: [],
	};
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPositiveInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const isBoundedCells = (v: unknown): v is number => isPositiveInt(v) && v <= MAX_CELLS;
/** Strip control, C1 and bidi chars, then bound: cleaned string or undefined. */
const boundedString = (v: unknown, max: number): string | undefined => {
	if (typeof v !== "string") return undefined;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control chars are the target
	const clean = v.replace(/[\u0000-\u001f\u007f\u0080-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");
	return clean.length > 0 && clean.length <= max ? clean : undefined;
};
/** Prototype-safe key: non-empty, bounded, not `__proto__`/`constructor`. */
const isSafeKey = (key: string): boolean =>
	key !== "__proto__" &&
	key !== "constructor" &&
	key !== "prototype" &&
	key.length > 0 &&
	key.length <= MAX_LABEL_LENGTH;
/** Glyph with control, C1 and bidi chars stripped; undefined when empty/overlong. */
const cleanGlyph = (v: unknown): string | undefined => {
	if (typeof v !== "string") return undefined;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control chars are the target
	const clean = v.replace(/[\u0000-\u001f\u007f\u0080-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");
	return clean.length > 0 && clean.length <= MAX_GLYPH_LENGTH ? clean : undefined;
};
const stringArray = (v: unknown): string[] | undefined => {
	if (!Array.isArray(v) || v.length > MAX_MESSAGES_PER_BUCKET) return undefined;
	const cleaned = v.map((item) => boundedString(item, MAX_MESSAGE_LENGTH));
	return cleaned.every((item): item is string => item !== undefined) ? cleaned : undefined;
};

function stringRecordOfArrays(v: unknown): Record<string, string[]> | undefined {
	if (!isRecord(v)) return undefined;
	const out: Record<string, string[]> = Object.create(null);
	const valid: [string, string[]][] = [];
	for (const [key, value] of Object.entries(v)) {
		if (!isSafeKey(key)) continue;
		const arr = stringArray(value);
		if (arr) valid.push([key, arr]);
	}
	for (const [key, arr] of valid.slice(0, MAX_MESSAGES_PER_BUCKET)) out[key] = arr;
	return out;
}

function resolveIntentBucket(raw: unknown): Record<string, string[]> | undefined {
	if (!isRecord(raw)) return undefined;
	const out: Record<string, string[]> = Object.create(null);
	const valid: [string, string[]][] = [];
	for (const [key, value] of Object.entries(raw)) {
		if (!isSafeKey(key)) continue;
		// `run` is a single line in the generic table, so a bare
		// string is accepted alongside an array of lines.
		if (key === "run") {
			const clean = boundedString(value, MAX_MESSAGE_LENGTH);
			if (clean) valid.push([key, [clean]]);
			else {
				const arr = stringArray(value);
				if (arr) valid.push([key, arr]);
			}
			continue;
		}
		const arr = stringArray(value);
		if (arr) valid.push([key, arr]);
	}
	for (const [key, arr] of valid.slice(0, MAX_MESSAGES_PER_BUCKET)) out[key] = arr;
	return out;
}

function resolveMessagePack(raw: unknown): PetMessagePack {
	if (!isRecord(raw)) return {};
	const pack: PetMessagePack = {};
	const mood = stringRecordOfArrays(raw.mood);
	if (mood) pack.mood = mood;
	const voices = stringArray(raw.workingVoices);
	if (voices) pack.workingVoices = voices;
	const time = stringRecordOfArrays(raw.time);
	if (time) pack.time = time;
	if (isRecord(raw.intent)) {
		const intent: Record<string, Record<string, string[]>> = Object.create(null);
		const valid: [string, Record<string, string[]>][] = [];
		for (const [key, value] of Object.entries(raw.intent)) {
			if (!isSafeKey(key)) continue;
			const bucket = resolveIntentBucket(value);
			if (bucket) valid.push([key, bucket]);
		}
		for (const [key, bucket] of valid.slice(0, MAX_MESSAGES_PER_BUCKET)) intent[key] = bucket;
		pack.intent = intent;
	}
	return pack;
}

function resolveCustomBar(raw: unknown): CustomBarConfig | undefined {
	if (!isRecord(raw)) return undefined;
	const id = boundedString(raw.id, MAX_LABEL_LENGTH);
	const label = boundedString(raw.label, MAX_LABEL_LENGTH);
	const source = boundedString(raw.source, MAX_LABEL_LENGTH);
	if (!id || !label || !source) return undefined;
	const bar: CustomBarConfig = { id, label, source };
	if (isFiniteNumber(raw.window) && raw.window > 0 && raw.window <= MAX_WINDOW_MINUTES) bar.window = raw.window;
	if (isFiniteNumber(raw.cap) && raw.cap > 0 && raw.cap <= 1e12) bar.cap = raw.cap;
	if (isBoundedCells(raw.cells)) bar.cells = raw.cells;
	if (isRecord(raw.glyphs)) {
		const filled = boundedString(raw.glyphs.filled, MAX_GLYPH_LENGTH);
		const empty = boundedString(raw.glyphs.empty, MAX_GLYPH_LENGTH);
		if (filled && empty) bar.glyphs = { filled, empty };
	}
	if (Array.isArray(raw.thresholds)) {
		const thresholds = raw.thresholds
			.slice(0, MAX_MESSAGES_PER_BUCKET)
			.flatMap((t) => (isRecord(t) && isFiniteNumber(t.pct) && t.pct >= 0 && t.pct <= 100 ? [{ pct: t.pct }] : []));
		if (thresholds.length) bar.thresholds = thresholds;
	}
	if (typeof raw.visible === "boolean") bar.visible = raw.visible;
	return bar;
}

/** Validate unknown input per-field; unknown keys are dropped. */
export function resolveConfig(raw: unknown): PokepetConfig {
	const config = defaultConfig();
	if (!isRecord(raw)) return config;

	if (isRecord(raw.feed) && isFiniteNumber(raw.feed.amount)) config.feed.amount = clampFeedAmount(raw.feed.amount);

	if (isRecord(raw.bars)) {
		if (isRecord(raw.bars.glyphs)) {
			const filled = cleanGlyph(raw.bars.glyphs.filled);
			if (filled) config.bars.glyphs.filled = filled;
			const empty = cleanGlyph(raw.bars.glyphs.empty);
			if (empty) config.bars.glyphs.empty = empty;
		}
		if (isRecord(raw.bars.cells)) {
			for (const key of ["energy", "h5", "week"] as const)
				if (isBoundedCells(raw.bars.cells[key])) config.bars.cells[key] = raw.bars.cells[key];
		}
		if (Array.isArray(raw.bars.thresholds)) {
			const thresholds = raw.bars.thresholds
				.slice(0, MAX_MESSAGES_PER_BUCKET)
				.flatMap((t) => (isRecord(t) && isFiniteNumber(t.pct) && t.pct >= 0 && t.pct <= 100 ? [{ pct: t.pct }] : []));
			if (thresholds.length) config.bars.thresholds = thresholds;
		}
		if (isRecord(raw.bars.colors)) {
			for (const [key, value] of Object.entries(raw.bars.colors)) {
				if (!isSafeKey(key)) continue;
				const clean = boundedString(value, MAX_LABEL_LENGTH);
				if (clean) config.bars.colors[key] = clean;
				else if (isFiniteNumber(value) && Number.isInteger(value) && value >= 0 && value <= 255)
					config.bars.colors[key] = value;
			}
		}
		const theme = boundedString(raw.bars.theme, MAX_LABEL_LENGTH);
		if (theme) config.bars.theme = theme;
		if (raw.bars.enabled === "auto" || typeof raw.bars.enabled === "boolean") config.bars.enabled = raw.bars.enabled;
	}

	if (isRecord(raw.messages) && isRecord(raw.messages.pets)) {
		const pets: Record<string, PetMessagePack> = Object.create(null);
		const valid = Object.entries(raw.messages.pets).filter(([slug]) => isSafeKey(slug));
		for (const [slug, pack] of valid.slice(0, MAX_MESSAGE_PACKS)) pets[slug] = resolveMessagePack(pack);
		config.messages.pets = pets;
	}

	if (isRecord(raw.dialog)) {
		if (raw.dialog.placement === "aboveEditor" || raw.dialog.placement === "belowEditor")
			config.dialog.placement = raw.dialog.placement;
		if (
			raw.dialog.position === "above" ||
			raw.dialog.position === "below" ||
			raw.dialog.position === "left" ||
			raw.dialog.position === "right"
		)
			config.dialog.position = raw.dialog.position;
	}

	// Clamp, do not reject: 3 → 2.0, 1.55 → 1.6, 0.1 → 0.5.
	if (isFiniteNumber(raw.zoom)) config.zoom = clampZoom(raw.zoom);

	if (Array.isArray(raw.customBars)) {
		for (const entry of raw.customBars.slice(0, MAX_CUSTOM_BARS)) {
			const bar = resolveCustomBar(entry);
			if (bar) config.customBars.push(bar);
		}
	}

	return config;
}

const configCache = new Map<string, { mtimeMs: number; size: number; ino: number; config: PokepetConfig }>();

export function clearConfigCache(path?: string): void {
	if (path) configCache.delete(path);
	else configCache.clear();
}

/** mtime+size+ino keyed: unchanged files return a clone, no re-parse. */
export function loadConfig(path = configPath()): PokepetConfig {
	try {
		const stat = statSync(path);
		if (stat.size > MAX_CONFIG_BYTES) {
			configCache.delete(path);
			return defaultConfig();
		}
		const cached = configCache.get(path);
		if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.ino === stat.ino)
			return structuredClone(cached.config);
		const buffer = readFileSync(path);
		if (buffer.length > MAX_CONFIG_BYTES) {
			configCache.delete(path);
			return defaultConfig();
		}
		const parsed = resolveConfig(JSON.parse(buffer.toString("utf8")) as unknown);
		configCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino, config: parsed });
		return structuredClone(parsed);
	} catch {
		configCache.delete(path);
		return defaultConfig();
	}
}

export function updateConfig(mutator: (config: PokepetConfig) => void, path = configPath()): PokepetConfig {
	const config = loadConfig(path);
	mutator(config);
	const resolved = resolveConfig(config);
	saveConfig(resolved, path);
	return resolved;
}

function fsyncDir(dir: string): void {
	try {
		const fd = openSync(dir, "r");
		try {
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
	} catch {
		/* directory fsync is best-effort on some platforms */
	}
}

export function saveConfig(config: PokepetConfig, path = configPath()): void {
	const resolved = resolveConfig(config);
	mkdirSync(dirname(path), { recursive: true });
	try {
		if (lstatSync(path).isSymbolicLink()) rmSync(path, { force: true });
	} catch {
		/* absent */
	}
	const content = `${JSON.stringify(resolved, null, 2)}\n`;
	for (let attempt = 0; attempt < 2; attempt++) {
		const tmpFile = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
		const fd = openSync(tmpFile, "wx"); // O_EXCL: never follow an existing name
		try {
			let offset = 0;
			while (offset < content.length) offset += writeSync(fd, content, offset);
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		// Re-check symlinks immediately before the write (rename).
		try {
			if (lstatSync(path).isSymbolicLink()) rmSync(path, { force: true });
		} catch {
			/* absent */
		}
		if (lstatSync(tmpFile).isSymbolicLink()) {
			rmSync(tmpFile, { force: true });
			continue;
		}
		try {
			renameSync(tmpFile, path);
		} catch (err) {
			rmSync(tmpFile, { force: true });
			throw err;
		}
		fsyncDir(dirname(path));
		break;
	}
	try {
		const stat = statSync(path);
		configCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino, config: structuredClone(resolved) });
	} catch {
		/* cache is best-effort */
	}
}

export function setFeedAmount(amount: number, path = configPath()): PokepetConfig {
	if (!Number.isFinite(amount)) return loadConfig(path); // no-op: no write
	return updateConfig((config) => {
		config.feed.amount = clampFeedAmount(amount);
	}, path);
}

export function setZoom(zoom: number, path = configPath()): PokepetConfig {
	if (!Number.isFinite(zoom)) return loadConfig(path); // no-op: no write
	return updateConfig((config) => {
		config.zoom = clampZoom(zoom);
	}, path);
}
