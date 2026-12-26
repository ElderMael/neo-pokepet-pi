/**
 * Single Petdex atlas pipeline shared by the ANSI and native renderers:
 * constants, validation, row/frame iteration, hashing, one CACHE_VERSION.
 */

import { createHash } from "node:crypto";
import type { Intent } from "./content.ts";
import type { Mood } from "./mons.ts";

export const PETDEX_ATLAS_COLS = 8;
export const PETDEX_ATLAS_ROWS = 9;
/** One cache version for both renderers (was 7 vs 1). */
export const CACHE_VERSION = 7;

export type PetdexState =
	| "idle"
	| "runRight"
	| "runLeft"
	| "wave"
	| "jump"
	| "failed"
	| "waiting"
	| "running"
	| "review";

/** Explicit row -> state contract: row index is this array's index. */
export const PETDEX_ROW_STATES: readonly PetdexState[] = [
	"idle",
	"runRight",
	"runLeft",
	"wave",
	"jump",
	"failed",
	"waiting",
	"running",
	"review",
];
export const PETDEX_STATES: PetdexState[] = [...PETDEX_ROW_STATES];
export const PETDEX_FRAME_COUNTS: Record<PetdexState, number> = {
	idle: 6,
	runRight: 8,
	runLeft: 8,
	wave: 4,
	jump: 5,
	failed: 8,
	waiting: 6,
	running: 6,
	review: 6,
};

export function selectPetdexState(mood: Mood, intent?: Intent): PetdexState {
	if (mood === "working" && intent === "review") return "review";
	switch (mood) {
		case "idle":
		case "sleep":
			return "idle";
		case "talking":
			return "wave";
		case "thinking":
			return "review";
		case "working":
			return "runRight";
		case "happy":
		case "hatch":
			return "jump";
		case "panic":
			return "failed";
		case "guard":
			return "waiting";
		case "running":
			return "running";
	}
}

/** One `working` contract: alternate runRight/runLeft by frame index
 * (unless reviewing), otherwise the mood's state. */
export function selectPetdexStateForFrame(mood: Mood, idx: number, intent?: Intent): PetdexState {
	if (mood === "working" && intent !== "review") return idx % 2 === 0 ? "runRight" : "runLeft";
	return selectPetdexState(mood, intent);
}

export function validateAtlasDimensions(width: number, height: number): { frameWidth: number; frameHeight: number } {
	if (!width || !height) throw new Error("spritesheet dimensions could not be read");
	if (width > 8192 || height > 8192 || width / PETDEX_ATLAS_COLS > 512 || height / PETDEX_ATLAS_ROWS > 512)
		throw new Error("spritesheet exceeds 8192px sheet / 512px frame limit");
	if (width % PETDEX_ATLAS_COLS !== 0 || height % PETDEX_ATLAS_ROWS !== 0) {
		throw new Error(`spritesheet must be an ${PETDEX_ATLAS_COLS}x${PETDEX_ATLAS_ROWS} atlas`);
	}
	return { frameWidth: width / PETDEX_ATLAS_COLS, frameHeight: height / PETDEX_ATLAS_ROWS };
}

export interface AtlasFrame {
	state: PetdexState;
	row: number;
	col: number;
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Iterate every row/frame in atlas order. */
export function* iterateAtlasFrames(frameWidth: number, frameHeight: number): Generator<AtlasFrame> {
	for (let row = 0; row < PETDEX_ROW_STATES.length; row++) {
		const state = PETDEX_ROW_STATES[row]!;
		for (let col = 0; col < PETDEX_FRAME_COUNTS[state]; col++) {
			yield { state, row, col, left: col * frameWidth, top: row * frameHeight, width: frameWidth, height: frameHeight };
		}
	}
}

export function hashAtlas(buffer: Buffer, ...parts: (string | number)[]): string {
	// NUL-separated parts: ("72","5") and ("7","25") must not collide.
	const hash = createHash("sha256").update(String(CACHE_VERSION)).update("\0");
	for (const part of parts) hash.update(String(part)).update("\0");
	return hash.update(buffer).digest("hex").slice(0, 20);
}
