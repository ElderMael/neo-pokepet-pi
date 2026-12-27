import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should break the render cycle with a leaf render hook", () => {
	// given pet-controller and terminal-sprite
	// when checking imports
	// then neither imports render.ts, and index registers the hook
	assert.doesNotMatch(read("extensions/pet-controller.ts"), /from "\.\/render\.ts"/);
	assert.doesNotMatch(read("extensions/terminal-sprite.ts"), /from "\.\/render\.ts"/);
	assert.match(read("extensions/index.ts"), /setRenderHook\(render\)/);
});

test("should share one working contract and EyesString validation", async () => {
	// given atlas and mons
	const { selectPetdexStateForFrame } = await import("../extensions/petdex-atlas.ts");
	const { buildFrame, MON } = await import("../extensions/mons.ts");
	// when selecting working frames and building a frame
	// then working alternates, and buildFrame validates eyes via splitEyes
	assert.equal(selectPetdexStateForFrame("working", 0), "runRight");
	assert.equal(selectPetdexStateForFrame("working", 1), "runLeft");
	assert.equal(selectPetdexStateForFrame("working", 0, "review"), "review");
	assert.match(read("extensions/mons.ts"), /e\.length !== 3/);
	assert.ok(buildFrame(MON.pikachu!, "idle", 0).length === 3);
});

test("should derive help and index description from one command table", async () => {
	// given the command table
	const { PET_COMMANDS, PET_COMMAND_HELP, PET_COMMAND_DESCRIPTION } = await import("../extensions/commands.ts");
	// when checking derivation
	// then help matches the table, aliases resolve, and the description lists every entry
	assert.deepEqual(
		PET_COMMAND_HELP.map((h) => h.cmd),
		PET_COMMANDS.map((c) => c.cmd),
	);
	assert.ok(PET_COMMANDS.find((c) => c.cmd === "setup")?.aliases?.includes("repair"));
	assert.ok(PET_COMMANDS.find((c) => c.cmd === "uninstall")?.aliases?.includes("delete"));
	for (const c of PET_COMMANDS) assert.ok(PET_COMMAND_DESCRIPTION.includes(c.usage.replace(/^\/pet /, "")), c.cmd);
	assert.match(read("extensions/index.ts"), /description: PET_COMMAND_DESCRIPTION/);
});

test("should gate companion scan behind a TTL and cap ps collection", async () => {
	// given electron-manager and pet-controller sources
	const { findCompanionPids } = await import("../extensions/electron-manager.ts");
	const first = findCompanionPids();
	const second = findCompanionPids();
	// when calling again within the TTL
	// then the cached array is returned, and ps runs via execFileSync args,
	// capped by the results break in JS rather than a head/grep pipeline
	assert.equal(first, second);
	assert.match(read("extensions/pet-controller.ts"), /execFileSync\("ps", \["-ax", "-o", "pid,comm"\]/);
	assert.match(read("extensions/pet-controller.ts"), /if \(results\.length >= limit\) break;/);
	assert.doesNotMatch(read("extensions/pet-controller.ts"), /head -n|grep -i/);
});

test("should re-arm the tick on reduced-motion change and fall back to Pikachu", () => {
	// given index and sprites sources
	// when checking
	// then a watchdog re-arms the interval and unknown large art falls back
	assert.match(read("extensions/index.ts"), /motionWatchdog/);
	assert.match(read("extensions/sprites.ts"), /LARGE\[monKey\] \?\? LARGE\.pikachu!/);
	assert.match(read("extensions/petdex.ts"), /invalidatePetCache/);
});
