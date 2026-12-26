import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { c } from "./colors.ts";
import { MON, type Mon } from "./mons.ts";
import type { PetdexPet } from "./petdex.ts";
import { state } from "./state.ts";

/** Shared mutable wiring state for the extracted modules. */
export const runtime = {
	ctxRef: undefined as ExtensionContext | undefined,
	animTimer: null as ReturnType<typeof setInterval> | null,
	motionWatchdog: null as ReturnType<typeof setInterval> | null,
	lastRendered: "",
	lastEnergyTick: Date.now(),
	activeImagePet: undefined as PetdexPet | undefined,
	termImageId: 1,
};

export const BALL = ["◓", "◑", "◒", "●"].map((f) => c(196, f));

export const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]!;
export const asciiMon = (): Mon => MON[state.asciiPetKey] ?? MON.pikachu!;
export const isPetdexStyle = (): boolean => state.style === "image" || state.style === "terminal";

export function imageName(): string {
	return runtime.activeImagePet?.metadata.displayName || state.imagePetSlug || "Petdex pet";
}

export function displayName(): string {
	return state.nick || (state.style === "ascii" ? asciiMon().name : imageName());
}

const MAX_WIDGET_COLUMNS = 72;
const MIN_WIDGET_COLUMNS = 24;
const WIDGET_MARGIN_COLUMNS = 4;

export function widgetColumns(): number {
	const terminalColumns = process.stdout.columns || 80;
	return Math.max(MIN_WIDGET_COLUMNS, Math.min(MAX_WIDGET_COLUMNS, terminalColumns - WIDGET_MARGIN_COLUMNS));
}
