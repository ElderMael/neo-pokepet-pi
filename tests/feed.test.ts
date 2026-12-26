import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-feed-home-"));
process.env.HOME = homeDir;
const agentDir = join(homeDir, ".pi", "agent");
mkdirSync(agentDir, { recursive: true });
const configFile = join(agentDir, "neopokepetpi.json");
test.after(() => rmSync(homeDir, { recursive: true, force: true }));

async function loadFeed() {
	const pc = await import("../extensions/pet-controller.ts");
	const { state } = await import("../extensions/state.ts");
	return { pc, state };
}

test("should feed the config amount on a bare feedPet call", async () => {
	// given energy 0 and config feed.amount 100
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 100 } }));
	const { pc, state } = await loadFeed();
	state.energy = 0;
	// when feeding with no argument
	const energy = pc.feedPet();
	// then 100 was fed from config
	assert.equal(energy, 100);
});

test("should feed 30 by default and persist an explicit amount", async () => {
	// given energy 0 and no config file
	rmSync(configFile, { force: true });
	const { pc, state } = await loadFeed();
	state.energy = 0;
	// when feeding bare, then feeding 55
	assert.equal(pc.feedPet(), 30);
	state.energy = 0;
	assert.equal(pc.feedPet(55), 55);
	// then 55 was written as the new default
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 55);
});

test("should clamp explicit amounts to 0-100", async () => {
	// given energy 0
	const { pc, state } = await loadFeed();
	state.energy = 0;
	// when feeding 999, then -5
	assert.equal(pc.feedPet(999), 100);
	state.energy = 0;
	assert.equal(pc.feedPet(-5), 0);
	// then the clamped value persisted
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 0);
});

test("should reject non-numeric feed via /pet feed abc with no feed or write", async () => {
	// given energy 10 and no config file
	rmSync(configFile, { force: true });
	const { pc, state } = await loadFeed();
	state.energy = 10;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: { msg: string; level: string }[] = [];
	const ctx = { ui: { notify: (msg: string, level: string) => notified.push({ msg, level }) } } as never;
	// when running /pet feed abc
	await handlePetCommand("feed abc", ctx);
	// then an error was notified and nothing fed or written
	assert.equal(notified[0]?.level, "error");
	assert.equal(state.energy, 10);
	assert.equal(existsSync(configFile), false);
	assert.equal(pc.parseFeedAmount("abc"), null);
});

test("should feed and persist via /pet feed 999 and bare /pet feed", async () => {
	// given energy 0
	const { state } = await loadFeed();
	state.energy = 0;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const ctx = { ui: { notify: () => {} } } as never;
	// when running /pet feed 999, then bare /pet feed from energy 0
	await handlePetCommand("feed 999", ctx);
	assert.equal(state.energy, 100);
	state.energy = 0;
	await handlePetCommand("feed", ctx);
	// then the persisted 100 fed again
	assert.equal(state.energy, 100);
});

test("should feed 30 for NaN and only write when the amount changes", async () => {
	// given energy 0 and config feed.amount 55
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 55 } }));
	const { pc, state } = await loadFeed();
	state.energy = 0;
	// when feeding NaN, then feeding the unchanged 30
	assert.equal(pc.feedPet(Number.NaN), 30);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 30);
	const { statSync, utimesSync } = await import("node:fs");
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	state.energy = 0;
	assert.equal(pc.feedPet(30), 30);
	// then the unchanged amount did not rewrite the file
	assert.equal(statSync(configFile).mtime.getTime(), when.getTime());
});

test("should feed and persist 100 via /pet feed 100", async () => {
	// given energy 0 and no config file
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const ctx = { ui: { notify: () => {} } } as never;
	// when running /pet feed 100, then bare /pet feed from energy 0
	await handlePetCommand("feed 100", ctx);
	assert.equal(state.energy, 100);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 100);
	state.energy = 0;
	await handlePetCommand("feed", ctx);
	// then the persisted 100 fed again
	assert.equal(state.energy, 100);
});
