import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should import awake.ts as the keep-awake source with no duplicate in index.ts", () => {
	// given index.ts and awake.ts
	const index = read("extensions/index.ts");
	// when locating keep-awake definitions
	// then index imports them and does not re-define startAwake/caffeinate spawn
	assert.match(index, /from "\.\/awake\.ts"/);
	assert.doesNotMatch(index, /function startAwake\(/);
	assert.doesNotMatch(index, /let awakeProc/);
	assert.match(read("extensions/awake.ts"), /export function startAwake/);
});

test("should surface async spawn errors before reporting success", () => {
	// given startAwake in awake.ts
	const src = read("extensions/awake.ts");
	// when it spawns
	// then it returns a Promise resolved on spawn/error
	assert.match(src, /Promise<AwakeResult>/);
	assert.match(src, /proc\.once\("spawn"/);
});

test("should route /pet size large through buildLargeFrame", async () => {
	// given commands.ts and render.ts
	const index = read("extensions/commands.ts") + read("extensions/render.ts");
	const { buildLargeFrame, hasLargeArt } = await import("../extensions/sprites.ts");
	// when checking size handling
	// then large ASCII uses buildLargeFrame and only for known art
	assert.match(index, /case "size":/);
	assert.match(index, /buildLargeFrame\(state\.asciiPetKey/);
	assert.equal(hasLargeArt("pikachu"), true);
	assert.equal(hasLargeArt("missingno"), false);
	assert.ok(buildLargeFrame("pikachu", { name: "Pikachu" } as never, "idle", 0).length > 3);
});
