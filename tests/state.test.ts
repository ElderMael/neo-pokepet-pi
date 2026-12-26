import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-state-home-"));
process.env.HOME = homeDir;
const agentDir = join(homeDir, ".pi", "agent");
mkdirSync(agentDir, { recursive: true });

test.after(() => rmSync(homeDir, { recursive: true, force: true }));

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
	writeFileSync(file, JSON.stringify({ energy: 150 }));
	assert.deepEqual(mod.loadSaved(), {});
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
