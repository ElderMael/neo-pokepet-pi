import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should detect npm --prefix test and dangerous compound commands", async () => {
	// given detectIntent
	const { detectIntent } = await import("../extensions/content.ts");
	// when detecting compound and prefixed commands
	// then the prefix falls through to test, and dangerous wins
	assert.equal(detectIntent("npm --prefix x test"), "test");
	assert.equal(detectIntent("git commit && rm -rf /tmp/x"), "dangerous");
	assert.equal(detectIntent("git commit"), "commit");
});

test("should key decoded native pets by file fingerprint", () => {
	// given prepareTerminalSprite source
	const src = read("extensions/terminal-sprite.ts");
	// when preparing
	// then both keys carry the pet.json+spritesheet fingerprint
	assert.match(src, /function petFingerprint/);
	assert.match(src, /decodedKey\.fingerprint === fingerprint/);
	assert.match(src, /petKey\.fingerprint === fingerprint/);
});

test("should contain each native frame and destroy the stream on error", () => {
	// given sources
	const native = read("extensions/petdex-native-renderer.ts");
	const mgr = read("extensions/electron-manager.ts");
	const main = read("extensions/electron/main.cjs");
	// when reading cached frames and serving spritesheets
	// then frames are contained per file, the stream has an error handler,
	// and Linux re-asserts on an interval
	assert.match(native, /resolveContainedPath\(root, frame\.filename\)/);
	assert.match(mgr, /\.on\("error", \(\) => res\.destroy\(\)\)/);
	assert.match(main, /setInterval\(reassertAlwaysOnTop, 1000\)/);
});
