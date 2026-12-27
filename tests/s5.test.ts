import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should map working to rows 1-2 in both terminal and Electron renderers", async () => {
	// given the renderers
	const { selectPetdexState } = await import("../extensions/petdex-renderer.ts");
	const renderer = read("extensions/electron/renderer.js");
	const native = read("extensions/petdex-atlas.ts");
	// when selecting working state
	// then terminal uses runRight/runLeft (rows 1-2) and Electron is direction-aware
	assert.equal(selectPetdexState("working"), "runRight");
	assert.match(native, /"runRight"/);
	assert.match(native, /"runLeft"/);
	assert.match(renderer, /direction === 1 \? "runRight" : "runLeft"/);
	assert.match(renderer, /runRight: 1/);
	assert.match(renderer, /runLeft: 2/);
});

test("should cache terminal-sprite prepare failure so tick does not retry every 180ms", () => {
	// given prepareTerminalSprite source
	const src = read("extensions/terminal-sprite.ts");
	// when locating the catch block
	// then it marks the pet unsupported with its key
	assert.match(
		src,
		/terminalSprite\.unsupported = true;\s*\n\s*terminalSprite\.petKey = \{ slug: pet\.slug, size, cols, fingerprint, zoom \};/,
	);
});

test("should dedup broadcastState and showBubble by text", () => {
	// given the manager and Electron renderer
	const manager = read("extensions/electron-manager.ts");
	const renderer = read("extensions/electron/renderer.js");
	// when broadcasting / showing a bubble
	// then identical payloads/texts are skipped
	assert.match(manager, /if \(fingerprint === lastBroadcastFingerprint\) return;/);
	assert.match(renderer, /lastBubbleText/);
	assert.match(renderer, /setTimeout\(\(\) => \{[\s\S]*?classList\.remove\("visible"\)/);
});

test("should pause tick and skip repeated stopElectron when hidden", () => {
	// given index.ts
	const tickSrc = read("extensions/pet-controller.ts");
	const renderSrc = read("extensions/render.ts");
	// when the pet is hidden
	// then tick returns before advancing and render stops Electron once
	assert.match(tickSrc, /if \(!state\.visible\) return;\s*\n\s*state\.frameIdx\+\+/);
	assert.match(renderSrc, /if \(runtime\.lastRendered !== "hidden"\) \{\s*\n\s*stopElectron\(\);/);
});
