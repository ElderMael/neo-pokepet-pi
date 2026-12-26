/**
 * Pet behaviour controller: mood, energy, tick, choose, feed.
 */

import { execSync } from "node:child_process";
import { basename } from "node:path";
import { isAwake } from "./awake.ts";
import { isReducedMotion } from "./colors.ts";
import { MESSAGES, TIME_LINES, timeBucket, workingMessage } from "./content.ts";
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
import { asciiMon, pick, runtime } from "./runtime.ts";
import { ENERGY_DECAY_PER_MS, saveState, state } from "./state.ts";
import { prepareTerminalSprite, resetTerminalSprite } from "./terminal-sprite.ts";

export { uninstallPetdexPet };

export const tickIntervalMs = (): number => (isReducedMotion() ? 360 : 180);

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

export function idlePool(): string[] {
	const base = [...MESSAGES.idle, ...TIME_LINES[timeBucket()]];
	if (state.style === "ascii") base.push(...asciiMon().quirks);
	else if (runtime.activeImagePet?.metadata.description) base.push(runtime.activeImagePet.metadata.description);
	if (state.energy < 20) base.push("*tummy rumbles* a berry? (/pet feed)", "running low... feed me?");
	return base;
}

export const addEnergy = (n: number): void => {
	state.energy = Math.max(0, Math.min(100, state.energy + n));
};

export function setMood(mood: Mood, opts: { message?: string } = {}): void {
	state.mood = mood;
	state.frameIdx = 0;
	state.message = opts.message ?? (mood === "idle" ? pick(idlePool()) : pick(MESSAGES[mood]));
	state.lastActivity = Date.now();
	callRender();
}

export function setWorkingLine(phase: Parameters<typeof workingMessage>[1], detail?: string): void {
	if (!runtime.ctxRef?.hasUI) return;
	runtime.ctxRef.ui.setWorkingMessage(
		runtime.ctxRef.ui.theme.fg("warning", workingMessage(state.asciiPetKey, phase, detail)),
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
	addEnergy(-elapsed * ENERGY_DECAY_PER_MS);

	const since = Date.now() - state.lastActivity;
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
	if (state.mood === "guard" && state.frameIdx % 40 === 0) state.message = pick(MESSAGES.guard);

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

function normalizedQueryForCommand(query: string | undefined, limit: number, escaped: string | undefined): string {
	if (query && escaped !== undefined) return `ps -ax -o pid,comm | grep -i -m ${limit} -F -- '${escaped}'`;
	return `ps -ax -o pid,comm | head -n ${limit + 1}`;
}

export function getSystemProcesses(query?: string, limit = 30): { pid: number; name: string }[] {
	try {
		// Cap collection at the display limit: pipe through head (or grep -m
		// for queries) so ps output is never fully materialised.
		const escaped = query?.replace(/'/g, `'\\''`);
		const output = execSync(normalizedQueryForCommand(query, limit, escaped), {
			encoding: "utf8",
			timeout: 2000,
			maxBuffer: 1024 * 1024,
		});
		const lines = output.split("\n").slice(1); // skip header
		const results: { pid: number; name: string }[] = [];
		const normalizedQuery = query?.toLowerCase();

		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed) continue;

			// split by first whitespace to get PID and Command Path
			const match = trimmed.match(/^(\d+)\s+(.+)$/);
			if (!match) continue;

			const pid = Number.parseInt(match[1]!, 10);
			const fullPath = match[2]!;
			const name = basename(fullPath);

			if (normalizedQuery) {
				if (name.toLowerCase().includes(normalizedQuery) || fullPath.toLowerCase().includes(normalizedQuery)) {
					results.push({ pid, name });
				}
			} else {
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

/** Shared feed action used by /pet feed and the Electron /action/feed handler. */
export function feedPet(): number {
	addEnergy(30);
	state.mood = "happy";
	state.message = "*nom nom* thank you!";
	state.lastActivity = Date.now();
	saveState();
	return state.energy;
}
