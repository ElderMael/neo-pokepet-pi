import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolateHome } from "./helpers/home.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const homeDir = isolateHome("neo-pokepet-pi-state-home-");
const agentDir = join(homeDir, ".pi", "agent");
mkdirSync(agentDir, { recursive: true });

test("should persist visible and restore it via applySavedState", async () => {
	// given a saved state with visible:false
	const mod = await import("../extensions/state.ts");
	mod.state.visible = false;
	mod.saveState();
	// when loading and applying it
	const saved = mod.loadSaved();
	mod.state.visible = true;
	mod.applySavedState(saved, () => true);
	// then visible is restored from disk
	assert.equal(saved.visible, false);
	assert.equal(mod.state.visible, false);
});

test("should write state atomically and leave no tmp file", async () => {
	// given a fresh save
	const mod = await import("../extensions/state.ts");
	mod.state.visible = true;
	mod.saveState();
	// when checking the directory
	// then only the final file exists and parses
	assert.equal(existsSync(join(agentDir, "pokepet-state.json.tmp")), false);
	assert.equal(JSON.parse(readFileSync(join(agentDir, "pokepet-state.json"), "utf8")).visible, true);
});

test("should reject corrupt JSON, invalid lastSeen and out-of-range energy in loadSaved", async () => {
	// given corrupt / invalid files in turn
	const mod = await import("../extensions/state.ts");
	const file = join(agentDir, "pokepet-state.json");
	writeFileSync(file, "{not json");
	assert.deepEqual(mod.loadSaved(), {});
	writeFileSync(file, JSON.stringify({ lastSeen: "not-a-date", energy: 50 }));
	assert.deepEqual(mod.loadSaved(), {});
	writeFileSync(file, JSON.stringify({ energy: 250 }));
	assert.deepEqual(mod.loadSaved(), {});
	writeFileSync(file, JSON.stringify({ energy: 150 }));
	assert.equal(mod.loadSaved().energy, 150);
	writeFileSync(file, JSON.stringify({ energy: -1 }));
	assert.deepEqual(mod.loadSaved(), {});
	writeFileSync(file, JSON.stringify({ energy: 50, lastSeen: new Date().toISOString() }));
	assert.equal(mod.loadSaved().energy, 50);
});

test("should share one energy decay rate for live and saved decay", async () => {
	// given the shared rate
	const { decayedEnergy, ENERGY_DECAY_PER_MS } = await import("../extensions/state.ts");
	// when decaying 450ms and one minute-equivalent
	// then both use the same per-ms rate
	assert.equal(ENERGY_DECAY_PER_MS, 0.02 / 450);
	assert.ok(Math.abs(decayedEnergy(100, 450) - 99.98) < 1e-9);
	assert.ok(Math.abs(decayedEnergy(100, 60_000) - (100 - 60_000 * ENERGY_DECAY_PER_MS)) < 1e-9);
	assert.equal(decayedEnergy(1, 60_000), 0);
});

test("should drain surge at 4x before base energy", async () => {
	const { decayedEnergy, SURGE_DECAY_PER_MS, ENERGY_DECAY_PER_MS } = await import("../extensions/state.ts");
	assert.equal(SURGE_DECAY_PER_MS, ENERGY_DECAY_PER_MS * 4);
	// 450 ms: surge loses 0.08, base loses 0.02 (surge-first, not 0.02 total).
	assert.ok(Math.abs(decayedEnergy(200, 450) - 199.9) < 1e-9);
	// Surge is gone in 100 / (4 * 0.02/450) ms; base then decays at 1x.
	assert.ok(Math.abs(decayedEnergy(150, 450 * 1250) - (100 - 450 * 1250 * ENERGY_DECAY_PER_MS)) < 1e-9);
});

test("should memoise a successful mkdir in logEvent, keeping rotation on the size check", () => {
	// given: logEvent source
	const src = readFileSync(join(repoRoot, "extensions/state.ts"), "utf8");
	const fn = src.slice(src.indexOf("export function logEvent"), src.indexOf("export function readEvents"));
	// when: logging an event
	// then: mkdirSync runs once, only until its success is memoised,
	// and rotation still triggers on the >256 KiB size check
	assert.match(src, /let eventDirReady = false;/);
	assert.equal((fn.match(/mkdirSync\(DIR/g) ?? []).length, 1);
	assert.match(fn, /if \(!eventDirReady\) \{\s*mkdirSync\(DIR, \{ recursive: true \}\);\s*eventDirReady = true;/);
	assert.match(fn, /existsSync\(EVENT_FILE\) && statSync\(EVENT_FILE\)\.size > 262_144/);
	assert.match(fn, /\.slice\(-1000\)/);
});

test("should rotate to the last 1000 lines over 256 KiB on logEvent", async () => {
	// given: an event file over 256 KiB with 3000 lines
	const mod = await import("../extensions/state.ts");
	const file = join(agentDir, "pokepet-events.jsonl");
	const line = (t: number) => `${JSON.stringify({ t, type: "x".repeat(100) })}\n`;
	writeFileSync(file, Array.from({ length: 3000 }, (_, i) => line(i)).join(""));
	// when: logging one more event
	mod.logEvent("edit");
	// then: only the last 1000 lines survive, plus the new event
	const lines = readFileSync(file, "utf8").trim().split("\n");
	assert.equal(lines.length, 1001);
	assert.equal(JSON.parse(lines[0]!).t, 2000);
	assert.equal(JSON.parse(lines.at(-1)!).type, "edit");
});

test("should skip mkdir after a successful logEvent, even if the dir is removed", async () => {
	// given: one successful logEvent
	const mod = await import("../extensions/state.ts");
	mod.logEvent("edit");
	rmSync(agentDir, { recursive: true, force: true });
	// when: logging again
	mod.logEvent("commit");
	// then: the memoised success means no mkdir recreates the dir
	assert.equal(existsSync(agentDir), false);
	mkdirSync(agentDir, { recursive: true }); // restore for later tests
});

async function loadHungry() {
	const pc = await import("../extensions/pet-controller.ts");
	const { state } = await import("../extensions/state.ts");
	const { runtime } = await import("../extensions/runtime.ts");
	return { pc, state, runtime };
}

function setupHungry(
	runtime: { ctxRef: unknown; lastEnergyTick: number },
	state: {
		energy: number;
		hungryNotified: boolean;
		visible: boolean;
		mood: string;
		lastActivity: number;
		frameIdx: number;
	},
	notified: { msg: string; level: string }[],
	energy: number,
) {
	runtime.ctxRef = { ui: { notify: (msg: string, level: string) => notified.push({ msg, level }) } } as never;
	state.energy = energy;
	state.hungryNotified = false;
	state.visible = true;
	state.mood = "idle";
	state.frameIdx = 1;
	state.lastActivity = Date.now();
	runtime.lastEnergyTick = Date.now();
}

test("should notify exactly once across many ticks below 10 energy", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 9);
	for (let i = 0; i < 5; i++) {
		runtime.lastEnergyTick = Date.now();
		pc.tick();
	}
	assert.equal(notified.length, 1);
	assert.match(notified[0]!.msg, /hungry/);
	assert.equal(state.hungryNotified, true);
});

test("should re-arm the hungry notify after recovery to >= 20", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 9);
	pc.tick();
	assert.equal(notified.length, 1);
	state.energy = 20;
	runtime.lastEnergyTick = Date.now();
	pc.tick();
	assert.equal(state.hungryNotified, false);
	state.energy = 9;
	runtime.lastEnergyTick = Date.now();
	pc.tick();
	assert.equal(notified.length, 2);
});

test("should not notify when fed first and should clear the latch on feed", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 9);
	state.hungryNotified = true;
	pc.feedPetResult(30);
	assert.equal(state.hungryNotified, false);
	assert.equal(state.energy, 39);
	runtime.lastEnergyTick = Date.now();
	pc.tick();
	assert.equal(notified.length, 0);
});

test("should not throw or latch when ctxRef is unset below 10 energy", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 9);
	runtime.ctxRef = undefined;
	pc.tick();
	assert.equal(state.hungryNotified, false);
	setupHungry(runtime, state, notified, 9);
	pc.tick();
	assert.equal(notified.length, 1);
});

test("should nap at the threshold (energy < 5) on tick", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 4);
	pc.tick();
	assert.equal(state.mood, "sleep");
});

test("should stay asleep across ticks below the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 4);
	state.mood = "happy";
	state.lastActivity = Date.now() - 100_000; // past idle/guard/sleep timers
	for (let i = 0; i < 5; i++) {
		state.energy = 4;
		runtime.lastEnergyTick = Date.now();
		pc.tick();
		assert.equal(state.mood, "sleep");
	}
});

test("should wake to happy on feed above the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 4);
	pc.tick();
	assert.equal(state.mood, "sleep");
	state.lastFeed = undefined;
	pc.feedPetResult(30);
	assert.equal(state.mood, "happy");
	assert.equal(state.energy, 34);
	runtime.lastEnergyTick = Date.now();
	pc.tick();
	assert.equal(state.mood, "happy");
});

test("should stay napping on a feed still below the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 2);
	pc.tick();
	assert.equal(state.mood, "sleep");
	state.lastFeed = undefined;
	pc.feedPetResult(1);
	assert.equal(state.energy, 3);
	assert.equal(state.mood, "sleep");
	state.lastFeed = undefined;
	pc.feedPetResult(30);
	assert.equal(state.mood, "happy");
	assert.equal(state.energy, 33);
});

test("should wake on a feed raising energy exactly to the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 4);
	pc.tick();
	assert.equal(state.mood, "sleep");
	state.lastFeed = undefined;
	pc.feedPetResult(1);
	assert.equal(state.energy, 5);
	assert.equal(state.mood, "happy");
	runtime.lastEnergyTick = Date.now();
	pc.tick();
	assert.equal(state.mood, "happy");
});

test("should nap when decay drops energy below the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 6);
	// stale lastEnergyTick: 30 s of decay drops energy 6 -> below 5
	runtime.lastEnergyTick = Date.now() - 30_000;
	pc.tick();
	assert.equal(state.mood, "sleep");
	assert.ok(state.energy < 5);
});

test("should wake to happy on a combo feed raising energy to the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 2);
	pc.tick();
	assert.equal(state.mood, "sleep");
	state.lastFeed = undefined;
	pc.feedPetResult(1);
	assert.equal(state.energy, 3);
	assert.equal(state.mood, "sleep");
	// second feed within the combo window stacks and wakes the pet
	const result = pc.feedPetResult(30);
	assert.equal(result.combo, true);
	assert.equal(state.energy, 33);
	assert.equal(state.mood, "happy");
});

test("should not nap at or above the threshold", async () => {
	const { pc, state, runtime } = await loadHungry();
	const notified: { msg: string; level: string }[] = [];
	setupHungry(runtime, state, notified, 5);
	pc.tick();
	assert.equal(state.mood, "idle");
	setupHungry(runtime, state, notified, 50);
	pc.tick();
	assert.equal(state.mood, "idle");
});

test("should parse event lines per-line, skipping corrupt lines", async () => {
	// given a mix of valid and corrupt event lines
	const mod = await import("../extensions/state.ts");
	writeFileSync(
		join(agentDir, "pokepet-events.jsonl"),
		`${JSON.stringify({ t: 1, type: "edit" })}\nnot-json\n${JSON.stringify({ t: 2, type: "commit" })}\n${JSON.stringify({ t: "bad", type: "x" })}\n`,
	);
	// when reading events
	const events = mod.readEvents();
	// then only valid lines survive
	assert.deepEqual(events, [
		{ t: 1, type: "edit" },
		{ t: 2, type: "commit" },
	]);
});
