import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");
const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-sec-home-"));
process.env.HOME = homeDir;
mkdirSync(join(homeDir, ".pi", "agent"), { recursive: true });
test.after(() => rmSync(homeDir, { recursive: true, force: true }));

test("should reject atlas sheets over 8192px or frames over 512px", async () => {
	// given validateAtlasDimensions
	const { validateAtlasDimensions } = await import("../extensions/petdex-atlas.ts");
	// when dimensions exceed the caps
	// then they throw, and a normal sheet still passes
	assert.throws(() => validateAtlasDimensions(8192 + 8, 288));
	assert.throws(() => validateAtlasDimensions(8 * 513, 9 * 32));
	assert.deepEqual(validateAtlasDimensions(256, 288), { frameWidth: 32, frameHeight: 32 });
});

test("should validate cached pet and native width/height on read", async () => {
	// given tampered cache files
	const { readCachedPet } = await import("../extensions/petdex-renderer.ts");
	const { readCachedNativePet } = await import("../extensions/petdex-native-renderer.ts");
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-sec-cache-"));
	writeFileSync(
		join(dir, "bad.json"),
		JSON.stringify({
			slug: "p",
			displayName: "P",
			size: "small",
			maxColumns: 18,
			maxRows: 6,
			frames: { idle: [[42]] },
		}),
	);
	writeFileSync(
		join(dir, "frames.json"),
		JSON.stringify({ slug: "p", displayName: "P", frameWidth: Infinity, frameHeight: 1, cacheKey: "h", frames: {} }),
	);
	// when reading them
	// then both are rejected
	assert.equal(readCachedPet(join(dir, "bad.json")), undefined);
	assert.equal(readCachedNativePet(join(dir, "frames.json")), undefined);
	rmSync(dir, { recursive: true, force: true });
});

test("should reject unvalidated saved fields in loadSaved", async () => {
	// given a state file with bad slug, nick, cap and sessions
	const mod = await import("../extensions/state.ts");
	const file = join(homeDir, ".pi", "agent", "pokepet-state.json");
	writeFileSync(file, JSON.stringify({ imagePetSlug: "../evil", nick: "x".repeat(65), cap5h: Infinity, sessions: -1 }));
	// when loading
	// then it is rejected wholesale
	assert.deepEqual(mod.loadSaved(), {});
	writeFileSync(file, JSON.stringify({ imagePetSlug: "boba", nick: "Pi", cap5h: 10_000_000, sessions: 2 }));
	assert.equal(mod.loadSaved().imagePetSlug, "boba");
});

test("should cap downloads, require http(s), env token and strict envInt", () => {
	// given sources
	// when checking
	// then caps, scheme checks, env token and digits-only envInt are present
	assert.match(read("extensions/petdex.ts"), /MAX_TEXT_BYTES/);
	assert.match(read("extensions/petdex.ts"), /MAX_SPRITE_BYTES/);
	assert.match(read("extensions/petdex.ts"), /assertHttpUrl/);
	assert.match(read("extensions/petdex.ts"), /writeFileNoSymlink/);
	assert.match(read("scripts/cli.js"), /readCapped/);
	assert.match(read("extensions/electron-manager.ts"), /PI_POKEPET_LAUNCH_TOKEN/);
	assert.match(read("extensions/electron-manager.ts"), /!origin \|\| !isAllowedOrigin/);
	assert.match(read("extensions/electron/main.cjs"), /\/\^\\d\+\$\//);
	assert.match(read("extensions/electron/main.cjs"), /PI_POKEPET_LAUNCH_TOKEN/);
	assert.match(read("extensions/pet-controller.ts"), /timeout: 2000/);
});
