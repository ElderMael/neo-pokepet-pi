import "./helpers/home.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";

const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-s9-"));
process.env.PI_POKEPET_PETDEX_DIR = petsDir;
let sprite: Buffer;
const seenSignals: unknown[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
	seenSignals.push(init?.signal);
	const url = String(input);
	if (url.includes("/api/manifest")) {
		return new Response(
			JSON.stringify({
				pets: [
					{
						slug: "nested-pet",
						displayName: "Nested",
						spritesheetUrl: "https://example.test/sprite.png",
						petJsonUrl: "https://example.test/pet.json",
					},
				],
			}),
			{ status: 200 },
		);
	}
	if (url.includes("/pet.json")) {
		return new Response(
			JSON.stringify({ id: "nested-pet", displayName: "Nested", description: "x", spritesheetPath: "sub/sprite.png" }),
			{ status: 200 },
		);
	}
	return new Response(sprite, { status: 200, headers: { "content-type": "image/png" } });
}) as typeof fetch;
test.after(() => {
	globalThis.fetch = originalFetch;
	rmSync(petsDir, { recursive: true, force: true });
});

test("should keep validated nested spritesheetPath and time out every fetch", async () => {
	// given a manifest whose pet.json declares sub/sprite.png
	sprite = await sharp({
		create: { width: 256, height: 288, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
	})
		.png()
		.toBuffer();
	const { installPetdexPet } = await import("../extensions/petdex.ts");
	// when installing
	const pet = await installPetdexPet("nested-pet");
	// then the validated path is kept and all fetches had a signal
	assert.equal(pet.metadata.spritesheetPath, "sub/sprite.png");
	assert.equal(existsSync(join(petsDir, "nested-pet", "sub", "sprite.png")), true);
	assert.ok(seenSignals.length >= 3 && seenSignals.every((s) => s instanceof AbortSignal));
});
