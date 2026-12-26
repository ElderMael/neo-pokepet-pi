/**
 * In-terminal Petdex sprite preparation (terminal style).
 */

import { statSync } from "node:fs";
import { join } from "node:path";
import { clampZoom, loadConfig } from "./config.ts";
import { loadLocalPetdexPet, type PetdexPet } from "./petdex.ts";
import { type NativeRenderedPet, prepareNativePetdexPet } from "./petdex-native-renderer.ts";
import { type RenderedPet, renderPetdexPetForColumns } from "./petdex-renderer.ts";
import { supportsNativeImagePets, supportsTrueColorPets } from "./petdex-widget.ts";
import { callRender } from "./render-hook.ts";
import { runtime, widgetColumns } from "./runtime.ts";
import { state } from "./state.ts";

export const terminalSprite = {
	ansiPet: undefined as RenderedPet | undefined,
	nativePet: undefined as NativeRenderedPet | undefined,
	// Decoded native pet, memoised until slug/size/cols/zoom change.
	decodedNativePet: undefined as NativeRenderedPet | undefined,
	decodedKey: undefined as { slug: string; size: string; cols: number; fingerprint: string; zoom: number } | undefined,
	unsupported: false,
	petKey: undefined as { slug: string; size: string; cols: number; fingerprint: string; zoom: number } | undefined,
	preparing: false,
};

function petFingerprint(pet: PetdexPet): string {
	try {
		const a = statSync(join(pet.dir, "pet.json"));
		const b = statSync(pet.spritesheetPath);
		return `${a.mtimeMs}:${a.size}:${b.mtimeMs}:${b.size}`;
	} catch {
		return "";
	}
}

export async function prepareTerminalSprite(): Promise<void> {
	if (state.style !== "terminal" || !state.imagePetSlug) return;
	const pet = loadLocalPetdexPet(state.imagePetSlug);
	if (!pet) return;
	runtime.activeImagePet = pet;
	const cols = widgetColumns();
	const size = state.size;
	const zoom = clampZoom(loadConfig().zoom);
	const fingerprint = petFingerprint(pet);
	// Decoded memo first: it is reachable when nativePet was cleared
	// externally but the decoded pet survived.
	if (
		!terminalSprite.nativePet &&
		terminalSprite.decodedNativePet &&
		terminalSprite.decodedKey?.slug === pet.slug &&
		terminalSprite.decodedKey.size === size &&
		terminalSprite.decodedKey.zoom === zoom &&
		terminalSprite.decodedKey.cols === cols &&
		terminalSprite.decodedKey.fingerprint === fingerprint &&
		supportsNativeImagePets()
	) {
		terminalSprite.nativePet = terminalSprite.decodedNativePet;
		terminalSprite.ansiPet = undefined;
		terminalSprite.unsupported = false;
		return;
	}
	const ready = terminalSprite.nativePet || terminalSprite.ansiPet || terminalSprite.unsupported;
	if (
		ready &&
		terminalSprite.petKey &&
		terminalSprite.petKey.slug === pet.slug &&
		terminalSprite.petKey.size === size &&
		terminalSprite.petKey.zoom === zoom &&
		terminalSprite.petKey.cols === cols &&
		terminalSprite.petKey.fingerprint === fingerprint
	) {
		return;
	}
	if (terminalSprite.preparing) return;
	terminalSprite.preparing = true;
	try {
		if (supportsNativeImagePets()) {
			if (
				terminalSprite.decodedNativePet &&
				terminalSprite.decodedKey?.slug === pet.slug &&
				terminalSprite.decodedKey.size === size &&
				terminalSprite.decodedKey.zoom === zoom &&
				terminalSprite.decodedKey.cols === cols &&
				terminalSprite.decodedKey.fingerprint === fingerprint
			) {
				terminalSprite.nativePet = terminalSprite.decodedNativePet;
			} else {
				terminalSprite.nativePet = await prepareNativePetdexPet(pet, size, zoom);
				terminalSprite.decodedNativePet = terminalSprite.nativePet;
				terminalSprite.decodedKey = { slug: pet.slug, size, cols, fingerprint, zoom };
			}
			terminalSprite.ansiPet = undefined;
			terminalSprite.unsupported = false;
		} else if (supportsTrueColorPets()) {
			terminalSprite.ansiPet = await renderPetdexPetForColumns(pet, size, cols, undefined, zoom);
			terminalSprite.nativePet = undefined;
			terminalSprite.decodedNativePet = undefined;
			terminalSprite.decodedKey = undefined;
			terminalSprite.unsupported = false;
		} else {
			// No image protocol and no 24-bit color (e.g. macOS Terminal.app):
			// fall back to the ASCII roster pet rendered below.
			terminalSprite.nativePet = undefined;
			terminalSprite.decodedNativePet = undefined;
			terminalSprite.decodedKey = undefined;
			terminalSprite.ansiPet = undefined;
			terminalSprite.unsupported = true;
		}
		terminalSprite.petKey = { slug: pet.slug, size, cols, fingerprint, zoom };
		runtime.lastRendered = "";
		callRender();
	} catch (err) {
		// Cache the failure: mark unsupported with this pet/size/width so
		// render()/tick() does not retry and re-notify every 180 ms.
		terminalSprite.unsupported = true;
		terminalSprite.petKey = { slug: pet.slug, size, cols, fingerprint, zoom };
		runtime.ctxRef?.ui.notify(
			`Couldn't prepare terminal sprite: ${err instanceof Error ? err.message : "unknown error"}; showing ASCII.`,
			"error",
		);
	} finally {
		terminalSprite.preparing = false;
	}
}

export function resetTerminalSprite(): void {
	terminalSprite.ansiPet = undefined;
	terminalSprite.nativePet = undefined;
	terminalSprite.decodedNativePet = undefined;
	terminalSprite.decodedKey = undefined;
	terminalSprite.unsupported = false;
	terminalSprite.petKey = undefined;
}
