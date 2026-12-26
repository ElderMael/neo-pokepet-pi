/**
 * In-terminal Petdex sprite preparation (terminal style).
 */

import { loadLocalPetdexPet } from "./petdex.ts";
import { type NativeRenderedPet, prepareNativePetdexPet } from "./petdex-native-renderer.ts";
import { type RenderedPet, renderPetdexPetForColumns } from "./petdex-renderer.ts";
import { supportsNativeImagePets, supportsTrueColorPets } from "./petdex-widget.ts";
import { callRender } from "./render-hook.ts";
import { runtime, widgetColumns } from "./runtime.ts";
import { state } from "./state.ts";

export const terminalSprite = {
	ansiPet: undefined as RenderedPet | undefined,
	nativePet: undefined as NativeRenderedPet | undefined,
	unsupported: false,
	petKey: undefined as { slug: string; size: string; cols: number } | undefined,
	preparing: false,
};

export async function prepareTerminalSprite(): Promise<void> {
	if (state.style !== "terminal" || !state.imagePetSlug) return;
	const pet = loadLocalPetdexPet(state.imagePetSlug);
	if (!pet) return;
	runtime.activeImagePet = pet;
	const cols = widgetColumns();
	const size = state.size;
	const ready = terminalSprite.nativePet || terminalSprite.ansiPet || terminalSprite.unsupported;
	if (
		ready &&
		terminalSprite.petKey &&
		terminalSprite.petKey.slug === pet.slug &&
		terminalSprite.petKey.size === size &&
		terminalSprite.petKey.cols === cols
	) {
		return;
	}
	if (terminalSprite.preparing) return;
	terminalSprite.preparing = true;
	try {
		if (supportsNativeImagePets()) {
			terminalSprite.nativePet = await prepareNativePetdexPet(pet);
			terminalSprite.ansiPet = undefined;
			terminalSprite.unsupported = false;
		} else if (supportsTrueColorPets()) {
			terminalSprite.ansiPet = await renderPetdexPetForColumns(pet, size, cols);
			terminalSprite.nativePet = undefined;
			terminalSprite.unsupported = false;
		} else {
			// No image protocol and no 24-bit color (e.g. macOS Terminal.app):
			// fall back to the ASCII roster pet rendered below.
			terminalSprite.nativePet = undefined;
			terminalSprite.ansiPet = undefined;
			terminalSprite.unsupported = true;
		}
		terminalSprite.petKey = { slug: pet.slug, size, cols };
		runtime.lastRendered = "";
		callRender();
	} catch (err) {
		// Cache the failure: mark unsupported with this pet/size/width so
		// render()/tick() does not retry and re-notify every 180 ms.
		terminalSprite.unsupported = true;
		terminalSprite.petKey = { slug: pet.slug, size, cols };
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
	terminalSprite.unsupported = false;
	terminalSprite.petKey = undefined;
}
