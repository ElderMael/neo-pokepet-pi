/**
 * Pet behaviour controller: mood, energy, tick, choose, feed.
 */

import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { isAwake } from "./awake.ts";
import { isReducedMotion } from "./colors.ts";
import { clampFeedAmount, loadConfig, type PetMessagePack, parseFeedAmount, setFeedAmount } from "./config.ts";
import {
	type FeedFood,
	type FeedResultLike,
	feedComboLine,
	feedPetLine,
	type Intent,
	intentFail,
	intentOk,
	intentRun,
	moodLines,
	pickFeedFood,
	timeBucket,
	timeLines,
	workingMessage,
} from "./content.ts";
import { MON, type Mood } from "./mons.ts";
import {
	loadLocalPetdexPet,
	PETDEX_PETS_DIR,
	type PetdexManifestPet,
	type PetdexPet,
	resolvePetdexPetDir,
	uninstallPetdexPet,
} from "./petdex.ts";
import { callRender } from "./render-hook.ts";
import { asciiMon, isPetdexStyle, pick, runtime } from "./runtime.ts";
import { ENERGY_DECAY_PER_MS, saveState, state } from "./state.ts";
import { prepareTerminalSprite, resetTerminalSprite } from "./terminal-sprite.ts";

export { uninstallPetdexPet };

export const tickIntervalMs = (): number => (isReducedMotion() ? 360 : 180);

/** Below this energy, `tick` naps the pet until a feed raises energy above it. */
export const NAP_ENERGY_THRESHOLD = 5;

export function isValidKillPid(
	value: string,
	selfPid: number = process.pid,
	parentPid: number = process.ppid,
): number | null {
	if (!/^\d+$/.test(value)) return null;
	const pid = Number.parseInt(value, 10);
	if (!Number.isSafeInteger(pid) || pid < 2 || pid > 2147483647 || pid === selfPid || pid === parentPid) return null;
	return pid;
}

export function resolveUninstallTargetDir(slug: string): string | null {
	return resolvePetdexPetDir(PETDEX_PETS_DIR, slug);
}

/** Active pet slug: `asciiPetKey` for ASCII, `imagePetSlug` for Petdex styles. */
export function activeMessageSlug(): string | undefined {
	return (isPetdexStyle() ? state.imagePetSlug : state.asciiPetKey) || undefined;
}

/** Active slug and its `messages.pets` pack, from a single `loadConfig()`. */
function activePack(): { slug: string | undefined; pack: PetMessagePack | undefined } {
	const slug = activeMessageSlug();
	if (!slug) return { slug: undefined, pack: undefined };
	const pets = loadConfig().messages.pets;
	return { slug, pack: Object.hasOwn(pets, slug) ? pets[slug] : undefined };
}

/** `messages.pets` pack for the active slug; unknown slugs have none. */
export function messagePack(): PetMessagePack | undefined {
	return activePack().pack;
}

export const intentRunLine = (intent: Intent): string => intentRun(intent, messagePack());

export const intentOkLines = (intent: Intent): string[] => intentOk(intent, messagePack());

export const intentFailLines = (intent: Intent): string[] => intentFail(intent, messagePack());

export function idlePool(pack: PetMessagePack | undefined = messagePack()): string[] {
	const base = [...moodLines("idle", pack), ...timeLines(timeBucket(), pack)];
	if (state.style === "ascii") base.push(...asciiMon().quirks);
	else if (runtime.activeImagePet?.metadata.description) base.push(runtime.activeImagePet.metadata.description);
	if (state.energy < 20)
		base.push(
			"🍇 *tummy rumbles* a berry? (/pet feed)",
			"🍓 running low... feed me? (/pet feed)",
			"⚡ energy's dipping — snack time? (/pet feed)",
			"🥺 *pats empty tummy* ... (/pet feed)",
		);
	return base;
}

export const addEnergy = (n: number): void => {
	state.energy = Math.max(0, Math.min(100, state.energy + n));
};

export function setMood(mood: Mood, opts: { message?: string } = {}): void {
	state.mood = mood;
	state.frameIdx = 0;
	const pack = messagePack();
	state.message = opts.message ?? (mood === "idle" ? pick(idlePool(pack)) : pick(moodLines(mood, pack)));
	state.lastActivity = Date.now();
	callRender();
}

export function setWorkingLine(phase: Parameters<typeof workingMessage>[1], detail?: string): void {
	if (!runtime.ctxRef?.hasUI) return;
	const { slug, pack } = activePack();
	runtime.ctxRef.ui.setWorkingMessage(
		runtime.ctxRef.ui.theme.fg("warning", workingMessage(slug ?? "pikachu", phase, detail, pack)),
	);
}

export function clearWorkingLine(): void {
	if (!runtime.ctxRef?.hasUI) return;
	runtime.ctxRef.ui.setWorkingMessage();
}

export async function activateImagePet(slug: string): Promise<PetdexPet> {
	const pet = loadLocalPetdexPet(slug);
	if (!pet) throw new Error(`No installed Petdex pet named ${slug}. Try /pet install ${slug}`);
	runtime.activeImagePet = pet;
	state.imagePetSlug = pet.slug;
	runtime.lastRendered = "";
	return pet;
}

export async function ensureImageReady(): Promise<void> {
	if (state.style !== "image" || !state.imagePetSlug) return;
	if (runtime.activeImagePet?.slug !== state.imagePetSlug) {
		await activateImagePet(state.imagePetSlug);
	}
}

export function tick(): void {
	const now = Date.now();
	const elapsed = now - runtime.lastEnergyTick;
	runtime.lastEnergyTick = now;
	if (!state.visible) return;
	state.frameIdx++;
	if (state.energy >= 20) state.hungryNotified = false;
	addEnergy(-elapsed * ENERGY_DECAY_PER_MS);
	if (state.energy < 10 && !state.hungryNotified && runtime.ctxRef) {
		state.hungryNotified = true;
		runtime.ctxRef?.ui.notify("🍇 hungry! feed me? (/pet feed)", "info");
	}
	// Nap until fed: force `sleep` below the nap threshold and suppress
	// every idle/guard/sleep-timer transition while napping. `feedPetResult`
	// wakes the pet to `happy`; if energy is still below the threshold the
	// next tick naps it again.
	if (state.energy < NAP_ENERGY_THRESHOLD) {
		if (state.mood !== "sleep") setMood("sleep");
		else callRender();
		return;
	}

	const since = now - state.lastActivity;
	const busy = state.mood === "talking" || state.mood === "thinking" || state.mood === "working";
	if (busy && !state.toolActive && since > 1500) {
		setMood("idle");
		return;
	}
	if ((state.mood === "happy" || state.mood === "panic" || state.mood === "hatch") && since > 3000) {
		setMood("idle");
		return;
	}
	if (state.mood === "idle" && since > 8_000 && isAwake()) {
		setMood("guard");
		return;
	}
	if (state.mood === "guard" && state.frameIdx % 40 === 0) state.message = pick(moodLines("guard", messagePack()));

	const sleepAfter = state.energy < 15 ? 30_000 : 90_000;
	if (state.mood === "idle" && since > sleepAfter) {
		setMood("sleep");
		return;
	}
	if (state.mood === "idle" && state.frameIdx % 40 === 0) state.message = pick(idlePool());
	callRender();
}

export function noteEdit(): boolean {
	const now = Date.now();
	state.editTimes = state.editTimes.filter((t) => now - t < 20_000);
	state.editTimes.push(now);
	return state.editTimes.length >= 4;
}

export function getSystemProcesses(query?: string, limit = 30): { pid: number; name: string }[] {
	try {
		// Args, not a shell: no pipeline, quoting, or shell injection.
		const output = execFileSync("ps", ["-ax", "-o", "pid,comm"], {
			encoding: "utf8",
			timeout: 2000,
			maxBuffer: 1024 * 1024,
		});
		const results: { pid: number; name: string }[] = [];
		const normalizedQuery = query?.toLowerCase();
		// Lazy line iteration: stop at limit without materialising the rest.
		let offset = 0;
		while (offset <= output.length && results.length < limit) {
			const nl = output.indexOf("\n", offset);
			const line = nl === -1 ? output.slice(offset) : output.slice(offset, nl);
			offset = nl === -1 ? output.length + 1 : nl + 1;
			const trimmed = line.trim();
			if (!trimmed || !/^\d/.test(trimmed)) continue; // header / blank

			// split by first whitespace to get PID and Command Path
			const match = trimmed.match(/^(\d+)\s+(.+)$/);
			if (!match) continue;

			const pid = Number.parseInt(match[1]!, 10);
			const fullPath = match[2]!;
			const name = basename(fullPath);

			// One lowercase pass over the line covers name and fullPath.
			if (!normalizedQuery || trimmed.toLowerCase().includes(normalizedQuery)) {
				results.push({ pid, name });
			}
			if (results.length >= limit) break;
		}
		return results;
	} catch (err) {
		console.error("Failed to fetch system processes:", err);
		return [];
	}
}

export function formatGalleryPet(pet: PetdexManifestPet): string {
	const by = pet.submittedBy ? ` by ${pet.submittedBy}` : "";
	const kind = pet.kind ? ` (${pet.kind})` : "";
	return `${pet.slug} - ${pet.displayName}${kind}${by}`;
}

export async function choosePet(value: string): Promise<string> {
	const key = value.toLowerCase();
	if (!key) throw new Error("Usage: /pet choose <id>");

	const installed = loadLocalPetdexPet(key);
	if (installed) {
		// Keep the current Petdex presentation (terminal sprite or desktop window);
		// only default to the window when coming from ASCII.
		if (state.style !== "terminal") state.style = "image";
		state.nick = "";
		await activateImagePet(key);
		if (state.style === "terminal") {
			resetTerminalSprite();
			await prepareTerminalSprite();
		}
		saveState();
		setMood("happy", { message: `${installed.metadata.displayName} joined from Petdex!` });
		return `Now partnered with ${installed.metadata.displayName}`;
	}

	if (MON[key]) {
		state.style = "ascii";
		state.asciiPetKey = key;
		state.nick = "";
		saveState();
		runtime.lastRendered = "";
		setMood("happy", { message: `I choose you, ${MON[key]?.name}! ✦` });
		return `Now partnered with ${MON[key]?.name}`;
	}

	throw new Error(`Unknown pet. Try /pet list or /pet gallery ${key}`);
}

export { parseFeedAmount };

/**
 * Shared feed action used by /pet feed and the Electron /action/feed
 * handler. Bare calls resolve `feed.amount` from config (default 30);
 * an explicit amount is clamped to 0-100, fed, and persisted as the
 * new default.
 */
/** Combo window: a second feed within this of the first stacks into one combo. */
export const FEED_COMBO_WINDOW_MS = 3000;

export interface FeedResult extends FeedResultLike {
	food: FeedFood;
	/** True when this feed stacked with the previous one into a combo. */
	combo: boolean;
	/** Foods in this feed window: `[picked]` for a single, `[first, second]` for a combo. */
	foods: FeedFood[];
	/** `foods` when `combo`, else `[]`. */
	comboFoods: FeedFood[];
}

/**
 * Feed and report the whole story: resolved amount, energy before and
 * after, and the food picked — so callers can render fanfare that
 * matches the pet's bubble line exactly.
 */
export function feedPetResult(amount?: number, food?: FeedFood): FeedResult {
	let resolved: number;
	if (amount === undefined) {
		// Named food alone uses its own amount (Maximum Tomato: 100);
		// bare calls use the config default. Neither persists.
		resolved = food ? food.amount : loadConfig().feed.amount;
	} else {
		// Finite-guard before clamp (NaN/Infinity -> 30); write only if changed.
		resolved = clampFeedAmount(amount);
		if (resolved !== loadConfig().feed.amount) {
			try {
				setFeedAmount(resolved);
			} catch {
				/* best-effort: a failed persist still feeds */
			}
		}
	}
	const now = Date.now();
	const picked = food ?? pickFeedFood();
	const prev = state.lastFeed;
	if (prev && !prev.combo && now - prev.at >= 0 && now - prev.at <= FEED_COMBO_WINDOW_MS) {
		// Second feed within the window of the first: one combo, both
		// energies applied, `before`/`amount` span both feeds.
		const foods = [prev.food, picked];
		addEnergy(resolved);
		state.hungryNotified = false;
		// Wake only once energy reaches the nap threshold; a feed that
		// leaves energy below it leaves the pet napping.
		state.mood = state.energy < NAP_ENERGY_THRESHOLD ? "sleep" : "happy";
		state.message = feedComboLine(foods, state.energy);
		state.lastFeed = { at: now, food: picked, amount: resolved, before: prev.before, combo: true };
		state.lastActivity = now;
		saveState();
		return {
			amount: prev.amount + resolved,
			before: prev.before,
			energy: state.energy,
			food: picked,
			combo: true,
			foods,
			comboFoods: foods,
		};
	}
	const before = Math.round(state.energy);
	addEnergy(resolved);
	state.hungryNotified = false;
	// Wake only once energy reaches the nap threshold; a feed that
	// leaves energy below it leaves the pet napping.
	state.mood = state.energy < NAP_ENERGY_THRESHOLD ? "sleep" : "happy";
	state.message = feedPetLine(resolved, state.energy, picked);
	state.lastFeed = { at: now, food: picked, amount: resolved, before, combo: false };
	state.lastActivity = now;
	saveState();
	return {
		amount: resolved,
		before,
		energy: state.energy,
		food: picked,
		combo: false,
		foods: [picked],
		comboFoods: [],
	};
}

export function feedPet(amount?: number, food?: FeedFood): number {
	return feedPetResult(amount, food).energy;
}
