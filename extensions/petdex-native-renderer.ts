/**
 * Extracts Petdex sprite-sheet frames as original-quality PNG images for Pi's
 * native terminal image renderer.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import sharp from "sharp";
import { clampZoom } from "./config.ts";
import type { Intent } from "./content.ts";
import type { Mood } from "./mons.ts";
import { isValidSlug, type PetdexPet, resolveContainedPath } from "./petdex.ts";
import {
	PETDEX_STATES as ATLAS_STATES,
	hashAtlas,
	iterateAtlasFrames,
	type PetdexState,
	selectPetdexStateForFrame,
	validateAtlasDimensions,
} from "./petdex-atlas.ts";
import type { RenderSize } from "./petdex-renderer.ts";
import { PETDEX_STATES, pruneCacheDir } from "./petdex-renderer.ts";

export interface NativePetdexFrame {
	base64: string;
	filename: string;
	width: number;
	height: number;
}

export interface NativeRenderedPet {
	slug: string;
	displayName: string;
	frameWidth: number;
	frameHeight: number;
	cacheKey: string;
	size: RenderSize;
	zoom: number;
	frames: Record<PetdexState, NativePetdexFrame[]>;
}

interface CachedNativeFrame {
	filename: string;
	width: number;
	height: number;
}

interface CachedNativePet {
	slug: string;
	displayName: string;
	frameWidth: number;
	frameHeight: number;
	cacheKey: string;
	size?: RenderSize;
	zoom?: number;
	frames: Record<PetdexState, CachedNativeFrame[]>;
}

const CACHE_DIR = join(homedir(), ".pi", "agent", "pokepet-cache", "petdex-native");

function hashFor(buffer: Buffer, size: RenderSize, zoom: number): string {
	// Zoom and preset are hash parts: small@2.0 and large@1.0 differ.
	return hashAtlas(buffer, size, clampZoom(zoom));
}

function cacheDir(slug: string, hash: string): string {
	return join(CACHE_DIR, isValidSlug(slug) ? slug : "invalid", /^[a-f0-9]+$/.test(hash) ? hash : "invalid");
}

function isSafeCacheFilename(filename: unknown): filename is string {
	return (
		typeof filename === "string" &&
		filename !== "" &&
		filename !== "." &&
		filename !== ".." &&
		basename(filename) === filename
	);
}

function cacheManifestPath(slug: string, hash: string): string {
	return join(cacheDir(slug, hash), "frames.json");
}

export function readCachedNativePet(path: string): NativeRenderedPet | undefined {
	try {
		if (!existsSync(path)) return undefined;
		const cached = JSON.parse(readFileSync(path, "utf8")) as CachedNativePet;
		if (typeof cached.slug !== "string" || typeof cached.displayName !== "string") return undefined;
		for (const k of ["frameWidth", "frameHeight"] as const)
			if (typeof cached[k] !== "number" || !Number.isFinite(cached[k]) || cached[k] <= 0) return undefined;
		if (!cached.frames || typeof cached.frames !== "object") return undefined;
		// Validate the cache root once (realpath walk); frames then use a
		// plain join + basename check, never another containment walk.
		const resolvedManifest = resolveContainedPath(dirname(path), basename(path));
		if (!resolvedManifest) return undefined;
		const root = dirname(resolvedManifest);
		const frames = {} as Record<PetdexState, NativePetdexFrame[]>;
		for (const state of PETDEX_STATES) {
			frames[state] = [];
			for (const frame of cached.frames[state] ?? []) {
				if (
					typeof frame.width !== "number" ||
					!Number.isFinite(frame.width) ||
					frame.width <= 0 ||
					typeof frame.height !== "number" ||
					!Number.isFinite(frame.height) ||
					frame.height <= 0
				)
					return undefined;
				if (!isSafeCacheFilename(frame.filename)) return undefined;
				const framePath = resolveContainedPath(root, frame.filename);
				if (!framePath || !existsSync(framePath)) return undefined;
				frames[state].push({
					...frame,
					base64: readFileSync(framePath).toString("base64"),
				});
			}
		}
		return { ...cached, size: cached.size ?? "small", zoom: cached.zoom ?? 1.0, frames };
	} catch {
		return undefined;
	}
}

export function writeCachedNativePet(path: string, rendered: NativeRenderedPet): void {
	try {
		const root = dirname(path);
		mkdirSync(root, { recursive: true });
		const cachedFrames = {} as Record<PetdexState, CachedNativeFrame[]>;
		for (const state of PETDEX_STATES) {
			cachedFrames[state] = [];
			for (const frame of rendered.frames[state]) {
				if (!isSafeCacheFilename(frame.filename)) continue;
				const framePath = resolveContainedPath(root, frame.filename);
				if (!framePath) continue;
				writeFileSync(framePath, Buffer.from(frame.base64, "base64"));
				cachedFrames[state].push({
					filename: frame.filename,
					width: frame.width,
					height: frame.height,
				});
			}
		}
		const cached: CachedNativePet = {
			slug: rendered.slug,
			displayName: rendered.displayName,
			frameWidth: rendered.frameWidth,
			frameHeight: rendered.frameHeight,
			cacheKey: rendered.cacheKey,
			size: rendered.size,
			zoom: rendered.zoom,
			frames: cachedFrames,
		};
		writeFileSync(path, JSON.stringify(cached));
		pruneCacheDir(CACHE_DIR);
	} catch {
		/* cache is best-effort */
	}
}

export async function prepareNativePetdexPet(
	pet: PetdexPet,
	size: RenderSize = "small",
	zoom = 1.0,
): Promise<NativeRenderedPet> {
	const buffer = readFileSync(pet.spritesheetPath);
	const hash = hashFor(buffer, size, zoom);
	const path = cacheManifestPath(pet.slug, hash);
	const cached = readCachedNativePet(path);
	if (cached) return cached;

	const metadata = await sharp(buffer).metadata();
	const { frameWidth, frameHeight } = validateAtlasDimensions(metadata.width ?? 0, metadata.height ?? 0);
	const frames = {} as Record<PetdexState, NativePetdexFrame[]>;
	for (const state of ATLAS_STATES) frames[state] = [];
	for (const frame of iterateAtlasFrames(frameWidth, frameHeight)) {
		const png = await sharp(buffer).extract(frame).png().toBuffer();
		frames[frame.state]!.push({
			base64: png.toString("base64"),
			filename: `${frame.state}-${frame.col}.png`,
			width: frameWidth,
			height: frameHeight,
		});
	}

	const rendered: NativeRenderedPet = {
		slug: pet.slug,
		displayName: pet.metadata.displayName,
		frameWidth,
		frameHeight,
		cacheKey: hash,
		size,
		zoom: clampZoom(zoom),
		frames,
	};
	writeCachedNativePet(path, rendered);
	return rendered;
}

export function getNativePetdexFrame(
	rendered: NativeRenderedPet,
	mood: Mood,
	idx: number,
	intent?: Intent,
): NativePetdexFrame | undefined {
	const state = selectPetdexStateForFrame(mood, idx, intent);
	const frames = rendered.frames[state] ?? rendered.frames.idle;
	return frames[idx % frames.length] ?? frames[0];
}
