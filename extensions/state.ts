/**
 * Runtime state, cross-session persistence, and bond tiers.
 *
 * `state` is a shared singleton mutated by index.ts. Persistence writes small
 * files under ~/.pi/agent/ (pokepet-state.json + pokepet-events.jsonl).
 */

import {
	appendFileSync,
	closeSync,
	existsSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	readSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ENERGY_BASE, ENERGY_MAX } from "./config.ts";
import type { FeedFood, Intent } from "./content.ts";
import type { Mon, Mood } from "./mons.ts";
import { isValidSlug } from "./petdex.ts";

const DIR = join(homedir(), ".pi", "agent");
const STATE_FILE = join(DIR, "pokepet-state.json");
const EVENT_FILE = join(DIR, "pokepet-events.jsonl");

export interface PokeState {
	style: "ascii" | "image" | "terminal";
	asciiPetKey: string;
	imagePetSlug: string;
	nick: string;
	mood: Mood;
	frameIdx: number;
	message: string;
	visible: boolean;
	/** Preset only (S5); effective size is preset × config.zoom. */
	size: "small" | "large";
	lastActivity: number;
	lastIntent?: Intent;
	sessions: number;
	firstMet: string;
	energy: number;
	failStreak: number;
	editTimes: number[];
	/** True while a tool is executing, so the pet doesn't go idle mid-run. */
	toolActive: boolean;
	/** Latched once the hungry (< 10 energy) notify fires; re-armed at >= 20 or on feed. */
	hungryNotified: boolean;
	/** Last feed, for combo detection: a second feed within 3 s stacks into one combo. Not persisted. */
	lastFeed?: { at: number; food: FeedFood; amount: number; before: number; combo: boolean };
	/** User-configurable token caps for the rolling 5h / weekly usage bars. */
	cap5h: number;
	capWeek: number;
}

export const DEFAULT_CAP_5H = 10_000_000;
export const DEFAULT_CAP_WEEK = 50_000_000;

/** Single energy-decay rate: 0.02 energy per 450 ms, shared by live tick decay
 * and saved-state decay so both paths agree. */
export const ENERGY_DECAY_PER_MS = 0.02 / 450;
/** Surge (past `ENERGY_BASE`) decays 4× faster, draining first. */
export const SURGE_DECAY_PER_MS = ENERGY_DECAY_PER_MS * 4;

/** Decay `energy` over `elapsedMs`: surge drains at 4×, base at 1×. */
export function decayedEnergy(energy: number, elapsedMs: number): number {
	const elapsed = Math.max(0, elapsedMs);
	const surge = Math.max(0, energy - ENERGY_BASE);
	const remainingSurge = Math.max(0, surge - elapsed * SURGE_DECAY_PER_MS);
	const base = Math.max(0, Math.min(ENERGY_BASE, energy));
	return Math.max(0, Math.min(ENERGY_MAX, remainingSurge + Math.max(0, base - elapsed * ENERGY_DECAY_PER_MS)));
}

export const state: PokeState = {
	style: "ascii",
	asciiPetKey: "pikachu",
	imagePetSlug: "",
	nick: "",
	mood: "hatch",
	frameIdx: 0,
	message: "",
	visible: true,
	size: "small",
	lastActivity: Date.now(),
	sessions: 0,
	firstMet: new Date().toISOString(),
	energy: 85,
	failStreak: 0,
	editTimes: [],
	toolActive: false,
	hungryNotified: false,
	cap5h: DEFAULT_CAP_5H,
	capWeek: DEFAULT_CAP_WEEK,
};

export interface SavedState {
	style: "ascii" | "image" | "terminal";
	asciiPetKey: string;
	imagePetSlug: string;
	/** Legacy key from versions that only supported the ASCII Pokemon roster. */
	monKey?: string;
	nick: string;
	size: "small" | "large";
	sessions: number;
	firstMet: string;
	lastSeen: string;
	energy: number;
	cap5h?: number;
	capWeek?: number;
	visible?: boolean;
}

export function loadSaved(): Partial<SavedState> {
	try {
		if (!existsSync(STATE_FILE)) return {};
		const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8")) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const saved = parsed as Partial<SavedState>;
		if (
			saved.lastSeen !== undefined &&
			(typeof saved.lastSeen !== "string" || Number.isNaN(Date.parse(saved.lastSeen)))
		) {
			return {};
		}
		if (
			saved.energy !== undefined &&
			(typeof saved.energy !== "number" ||
				!Number.isFinite(saved.energy) ||
				saved.energy < 0 ||
				saved.energy > ENERGY_MAX)
		) {
			return {};
		}
		if (saved.visible !== undefined && typeof saved.visible !== "boolean") return {};
		if (saved.style !== undefined && !["ascii", "image", "terminal"].includes(saved.style)) return {};
		if (saved.size !== undefined && !["small", "large"].includes(saved.size)) return {};
		if (
			saved.imagePetSlug !== undefined &&
			!(typeof saved.imagePetSlug === "string" && (saved.imagePetSlug === "" || isValidSlug(saved.imagePetSlug)))
		)
			return {};
		if (saved.nick !== undefined && (typeof saved.nick !== "string" || saved.nick.length > 64)) return {};
		if (
			saved.firstMet !== undefined &&
			(typeof saved.firstMet !== "string" || Number.isNaN(Date.parse(saved.firstMet)))
		)
			return {};
		if (
			saved.sessions !== undefined &&
			(typeof saved.sessions !== "number" || !Number.isInteger(saved.sessions) || saved.sessions < 0)
		)
			return {};
		for (const k of ["cap5h", "capWeek"] as const)
			if (
				saved[k] !== undefined &&
				(typeof saved[k] !== "number" || !Number.isFinite(saved[k]) || saved[k] <= 0 || saved[k] > 1e12)
			)
				return {};
		return saved;
	} catch {
		return {};
	}
}

export function applySavedState(saved: Partial<SavedState>, hasAsciiPet: (key: string) => boolean): void {
	const asciiKey = saved.asciiPetKey || saved.monKey;
	if (asciiKey && hasAsciiPet(asciiKey)) state.asciiPetKey = asciiKey;
	if (saved.style === "image" || saved.style === "ascii" || saved.style === "terminal") state.style = saved.style;
	if (typeof saved.imagePetSlug === "string" && (saved.imagePetSlug === "" || isValidSlug(saved.imagePetSlug)))
		state.imagePetSlug = saved.imagePetSlug;
	if (typeof saved.nick === "string" && saved.nick.length <= 64) state.nick = saved.nick;
	if (saved.size === "large" || saved.size === "small") state.size = saved.size;
	if (typeof saved.firstMet === "string" && !Number.isNaN(Date.parse(saved.firstMet))) state.firstMet = saved.firstMet;
	if (typeof saved.visible === "boolean") state.visible = saved.visible;
	if (
		typeof saved.energy === "number" &&
		Number.isFinite(saved.energy) &&
		saved.energy >= 0 &&
		saved.energy <= ENERGY_MAX
	) {
		const elapsedMs =
			saved.lastSeen && !Number.isNaN(Date.parse(saved.lastSeen))
				? Math.max(0, Date.now() - Date.parse(saved.lastSeen))
				: 0;
		state.energy = decayedEnergy(saved.energy, elapsedMs);
	}
	if (typeof saved.cap5h === "number" && Number.isFinite(saved.cap5h) && saved.cap5h > 0 && saved.cap5h <= 1e12)
		state.cap5h = saved.cap5h;
	if (typeof saved.capWeek === "number" && Number.isFinite(saved.capWeek) && saved.capWeek > 0 && saved.capWeek <= 1e12)
		state.capWeek = saved.capWeek;
	state.sessions =
		(typeof saved.sessions === "number" && Number.isInteger(saved.sessions) && saved.sessions >= 0
			? saved.sessions
			: 0) + 1;
}

export function saveState(): void {
	try {
		mkdirSync(DIR, { recursive: true });
		const data: SavedState = {
			style: state.style,
			asciiPetKey: state.asciiPetKey,
			imagePetSlug: state.imagePetSlug,
			nick: state.nick,
			size: state.size,
			sessions: state.sessions,
			firstMet: state.firstMet,
			lastSeen: new Date().toISOString(),
			energy: Math.round(state.energy),
			cap5h: state.cap5h,
			capWeek: state.capWeek,
			visible: state.visible,
		};
		const tmpFile = `${STATE_FILE}.tmp`;
		try {
			if (lstatSync(tmpFile).isSymbolicLink()) rmSync(tmpFile, { force: true });
		} catch {
			/* absent */
		}
		try {
			if (lstatSync(STATE_FILE).isSymbolicLink()) rmSync(STATE_FILE, { force: true });
		} catch {
			/* absent */
		}
		writeFileSync(tmpFile, JSON.stringify(data, null, 2));
		renameSync(tmpFile, STATE_FILE);
	} catch {
		/* best-effort */
	}
}

let eventDirReady = false;

export function logEvent(type: string): void {
	try {
		// Memoise a successful mkdir: later events skip it, so a
		// failure leaves the flag unset and the next event retries.
		if (!eventDirReady) {
			mkdirSync(DIR, { recursive: true });
			eventDirReady = true;
		}
		try {
			if (lstatSync(EVENT_FILE).isSymbolicLink()) rmSync(EVENT_FILE, { force: true });
		} catch {
			/* absent */
		}
		// Rotate on write: keep only the last 1000 lines once over 256 KiB.
		if (existsSync(EVENT_FILE) && statSync(EVENT_FILE).size > 262_144) {
			const kept = readFileSync(EVENT_FILE, "utf8").split("\n").filter(Boolean).slice(-1000);
			writeFileSync(EVENT_FILE, kept.map((l) => `${l}\n`).join(""));
		}
		try {
			appendFileSync(EVENT_FILE, `${JSON.stringify({ t: Date.now(), type })}\n`);
		} catch {
			// Dir may have been deleted: retry mkdir next event.
			eventDirReady = false;
		}
	} catch {
		eventDirReady = false;
		/* best-effort */
	}
}

export function readEvents(): { t: number; type: string }[] {
	try {
		if (!existsSync(EVENT_FILE)) return [];
		const size = statSync(EVENT_FILE).size;
		let text: string;
		if (size > 262_144) {
			const fd = openSync(EVENT_FILE, "r");
			try {
				const buf = Buffer.alloc(262_144);
				const read = readSync(fd, buf, 0, buf.length, size - 262_144);
				text = buf.subarray(0, read).toString("utf8");
			} finally {
				closeSync(fd);
			}
		} else text = readFileSync(EVENT_FILE, "utf8");
		return text
			.split("\n")
			.filter((l) => l.trim())
			.slice(-2000)
			.flatMap((l) => {
				try {
					const parsed = JSON.parse(l) as { t?: unknown; type?: unknown };
					return typeof parsed.t === "number" && typeof parsed.type === "string"
						? [{ t: parsed.t, type: parsed.type }]
						: [];
				} catch {
					return [];
				}
			});
	} catch {
		return [];
	}
}

export type Tier = "stranger" | "buddy" | "partner" | "bestie";

export function tierOf(sessions: number): Tier {
	if (sessions >= 50) return "bestie";
	if (sessions >= 15) return "partner";
	if (sessions >= 3) return "buddy";
	return "stranger";
}

export function greeting(tier: Tier, sessions: number, mon: Mon): string {
	switch (tier) {
		case "bestie":
			return `BESTIE! you're back! #${sessions}`;
		case "partner":
			return "my favorite trainer is back!";
		case "buddy":
			return "hey, good to see you again!";
		default:
			return `a wild ${mon.name} appeared!`;
	}
}

export interface PetPersonality {
	tier: "Common" | "Rare" | "Legendary";
	chaos: number;
	curiosity: number;
	snark: number;
}

function hashString(str: string): number {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		hash = (hash << 5) - hash + str.charCodeAt(i);
		hash |= 0; // Convert to 32bit integer
	}
	return Math.abs(hash);
}

export function getPetPersonality(slug: string, nick?: string): PetPersonality {
	const source = `${slug}:${nick ?? ""}`;
	const hash = hashString(source);

	const tierVal = hash % 100;
	let tier: "Common" | "Rare" | "Legendary" = "Common";
	if (tierVal >= 90) tier = "Legendary";
	else if (tierVal >= 60) tier = "Rare";

	const minVal = tier === "Legendary" ? 70 : tier === "Rare" ? 40 : 10;
	const maxVal = tier === "Legendary" ? 100 : tier === "Rare" ? 85 : 60;
	const range = maxVal - minVal;

	const chaos = minVal + ((hash >> 2) % range);
	const curiosity = minVal + ((hash >> 4) % range);
	const snark = minVal + ((hash >> 6) % range);

	return { tier, chaos, curiosity, snark };
}
