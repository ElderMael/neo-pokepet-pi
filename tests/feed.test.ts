import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { isolateHome } from "./helpers/home.ts";

const homeDir = isolateHome("neo-pokepet-pi-feed-home-");
const agentDir = join(homeDir, ".pi", "agent");
mkdirSync(agentDir, { recursive: true });
const configFile = join(agentDir, "neopokepetpi.json");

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
	state.lastFeed = undefined;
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
	state.lastFeed = undefined;
	// when feeding bare, then feeding 55
	assert.equal(pc.feedPet(), 30);
	state.energy = 0;
	state.lastFeed = undefined;
	assert.equal(pc.feedPet(55), 55);
	// then 55 was written as the new default
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 55);
});

test("should clamp explicit amounts to 0-100", async () => {
	// given energy 0
	const { pc, state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	// when feeding 999, then -5
	assert.equal(pc.feedPet(999), 100);
	state.energy = 0;
	state.lastFeed = undefined;
	assert.equal(pc.feedPet(-5), 0);
	// then the clamped value persisted
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 0);
});

test("should reject non-numeric feed via /pet feed abc with no feed or write", async () => {
	// given energy 10 and no config file
	rmSync(configFile, { force: true });
	const { pc, state } = await loadFeed();
	state.energy = 10;
	state.lastFeed = undefined;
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
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const ctx = { ui: { notify: () => {} } } as never;
	// when running /pet feed 999, then bare /pet feed from energy 0
	await handlePetCommand("feed 999", ctx);
	assert.equal(state.energy, 100);
	state.energy = 0;
	state.lastFeed = undefined;
	await handlePetCommand("feed", ctx);
	// then the persisted 100 fed again
	assert.equal(state.energy, 100);
});

test("should feed 30 for NaN and only write when the amount changes", async () => {
	// given energy 0 and config feed.amount 55
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 55 } }));
	const { pc, state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	// when feeding NaN, then feeding the unchanged 30
	assert.equal(pc.feedPet(Number.NaN), 30);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 30);
	const { statSync, utimesSync } = await import("node:fs");
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	state.energy = 0;
	state.lastFeed = undefined;
	assert.equal(pc.feedPet(30), 30);
	// then the unchanged amount did not rewrite the file
	assert.equal(statSync(configFile).mtime.getTime(), when.getTime());
});

test("should tier feed fanfare by amount and clamp out-of-range amounts", async () => {
	const { feedTier, FEED_FOODS } = await import("../extensions/content.ts");
	assert.equal(feedTier(0), "none");
	assert.equal(feedTier(5), "nibble");
	assert.equal(feedTier(10), "snack");
	assert.equal(feedTier(30), "feast");
	assert.equal(feedTier(60), "banquet");
	assert.equal(feedTier(100), "legendary");
	assert.equal(feedTier(101), "surge");
	assert.equal(feedTier(999), "surge");
	assert.equal(feedTier(Number.NaN), "feast"); // NaN -> default 30
	assert.ok(FEED_FOODS.length >= 8);
});

test("should render a surge line and FULL POWER++ past 100", async () => {
	const { feedPetLine, feedComboLine, parseFeedFood } = await import("../extensions/content.ts");
	const line = feedPetLine(100, 120, parseFeedFood("berry")!);
	assert.ok(line.includes("FULL POWER++!"));
	assert.ok(!line.includes("FULL POWER!"));
	assert.ok(
		feedComboLine([parseFeedFood("maximumtomato")!, parseFeedFood("Oran Berry")!], 120).includes("FULL POWER++!"),
	);
	assert.ok(
		feedComboLine([parseFeedFood("maximumtomato")!, parseFeedFood("Oran Berry")!], 100).includes("FULL POWER!"),
	);
});

test("should render a pet bubble line with food emoji and a full-power flourish at 100", async () => {
	const { feedPetLine, FEED_FOODS } = await import("../extensions/content.ts");
	const food = FEED_FOODS[0]!;
	const line = feedPetLine(100, 100, food);
	assert.match(line, /legendary feast|royal feast|FULL POWER!/);
	assert.ok(line.includes(food.emoji));
	assert.ok(line.includes("FULL POWER!"));
	const nibble = feedPetLine(5, 40, food);
	assert.ok(!nibble.includes("FULL POWER!"));
	assert.ok(nibble.includes(food.emoji));
});

test("should render a one-line fanfare notify with food emoji, amount, energy and pairing", async () => {
	const { feedNotify, parseFeedFood } = await import("../extensions/content.ts");
	const out = feedNotify("Pika", { amount: 30, before: 10, energy: 40 }, parseFeedFood("taco")!);
	assert.equal(out.split("\n").length, 1);
	assert.ok(out.startsWith("🌮"));
	assert.ok(out.includes("Pika"));
	assert.ok(out.includes("devoured a taco!"));
	assert.ok(out.includes("(+30 energy)"));
	assert.ok(out.includes("🙂 10 → 40"));
	assert.ok(out.includes("salsa & guacamole"));
	assert.equal((out.match(/▰/g) ?? []).length, 4);
	assert.equal((out.match(/▱/g) ?? []).length, 6);
	const fallback = feedNotify("  ", { amount: 0, before: 0, energy: 0 });
	assert.equal(fallback.split("\n").length, 1);
	assert.ok(fallback.includes("Your pet"));
	assert.ok(fallback.includes("(+0 energy)"));
});

test("should report amount, before and energy from feedPetResult and fanfare the bubble", async () => {
	rmSync(configFile, { force: true });
	const { pc, state } = await loadFeed();
	state.energy = 10;
	state.lastFeed = undefined;
	const result = pc.feedPetResult(30);
	assert.deepEqual(
		{ amount: result.amount, before: result.before, energy: result.energy },
		{ amount: 30, before: 10, energy: 40 },
	);
	assert.equal(result.food.emoji.length > 0, true);
	assert.equal(state.mood, "happy");
	assert.ok(state.message.includes(result.food.emoji));
});

test("should fanfare /pet feed with emoji, amount and energy bar", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed 30", ctx);
	const out = notified[0]!;
	assert.equal(out.split("\n").length, 1);
	assert.ok(out.includes("(+30 energy)"));
	assert.ok(out.includes("🙂 0 → 30"));
	assert.ok(/[🍇🍓🍎🍒🍊🥜🍪🍰🧁🍩🍬🍫🌮🍕🍔🍣🍜🍝🍟🍦🌭🥪🥗🥟🌯🍿🥞🍅🎉✨]/u.test(state.message));
});

test("should parse feed food words case- and separator-insensitively", async () => {
	const { parseFeedFood } = await import("../extensions/content.ts");
	const id = (v: string) => {
		const f = parseFeedFood(v);
		return f ? `${f.emoji} ${f.name} ${f.amount}` : null;
	};
	assert.equal(id("berry"), "🍇 berry 15");
	assert.equal(id("Oran Berry"), "🍓 Oran Berry 20");
	assert.equal(id("oran-berry"), "🍓 Oran Berry 20");
	assert.equal(id("DONUT"), "🍩 donut 20");
	assert.equal(id("chocolate-bar"), "🍫 chocolate bar 25");
	assert.equal(id("snack"), "🥜 protein snack 25");
	assert.equal(id("cake"), "🍰 cake slice 25");
	assert.equal(id("taco"), "🌮 taco 30");
	assert.equal(id("pizza"), "🍕 pizza slice 40");
	assert.equal(id("ice cream"), "🍦 ice cream 20");
	assert.equal(id("maximumtomato"), "🍅 Maximum Tomato 100");
	assert.equal(id("maximum tomato"), "🍅 Maximum Tomato 100");
	assert.equal(id("Maximum-Tomato"), "🍅 Maximum Tomato 100");
	assert.equal(id("tomato"), "🍅 Maximum Tomato 100");
	assert.equal(parseFeedFood("50"), null);
	assert.equal(parseFeedFood("dragon"), null);
});

test("should feed a named food at its own amount via /pet feed berry", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed berry", ctx);
	assert.equal(state.energy, 15); // berry's own amount, not the config default
	assert.ok(state.message.includes("🍇"));
	assert.ok(notified[0]!.includes("🍇"));
	assert.ok(notified[0]!.includes("(+15 energy)"));
	assert.ok(notified[0]!.includes("a yogurt parfait"));
	assert.equal(notified[0]!.split("\n").length, 1);
});

test("should feed maximumtomato for 100 and not persist it", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed maximumtomato", ctx);
	assert.equal(state.energy, 100);
	assert.ok(state.message.includes("🍅"));
	assert.ok(/maximum tomato|kirby/i.test(state.message));
	assert.ok(notified[0]!.includes("🍅"));
	assert.ok(notified[0]!.includes("(+100 energy)"));
	assert.ok(notified[0]!.includes("Kirby's legendary snack"));
	assert.equal(notified[0]!.split("\n").length, 1);
	assert.equal(existsSync(configFile), false);
});

test("should use the food emoji in both notify and bubble for /pet feed taco", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed taco", ctx);
	assert.equal(state.energy, 30); // taco's own amount
	assert.ok(notified[0]!.includes("🌮"));
	assert.ok(state.message.includes("🌮"));
	assert.ok(notified[0]!.includes("salsa & guacamole"));
	assert.equal(notified[0]!.split("\n").length, 1);
});

test("should accept food and amount in either order and persist the amount", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const ctx = { ui: { notify: () => {} } } as never;
	state.energy = 0;
	state.lastFeed = undefined;
	await handlePetCommand("feed donut 50", ctx);
	assert.equal(state.energy, 50);
	assert.ok(state.message.includes("🍩"));
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 50);
	state.energy = 0;
	state.lastFeed = undefined;
	await handlePetCommand("feed 20 donut", ctx);
	assert.equal(state.energy, 20);
	assert.ok(state.message.includes("🍩"));
});

test("should reject unknown and duplicate feed words without feeding or writing", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 10;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: { msg: string; level: string }[] = [];
	const ctx = { ui: { notify: (msg: string, level: string) => notified.push({ msg, level }) } } as never;
	await handlePetCommand("feed dragon", ctx);
	assert.equal(notified[0]?.level, "error");
	assert.equal(state.energy, 10);
	assert.equal(existsSync(configFile), false);
	await handlePetCommand("feed berry 10 20", ctx);
	assert.equal(notified[1]?.level, "error");
	assert.equal(state.energy, 10);
	assert.equal(existsSync(configFile), false);
});

test("should shout MAXIMUM TOMATO MAXIMUM for two Maximum Tomatoes by name/emoji", async () => {
	const { feedComboLine, feedComboNotify, FEED_FOODS } = await import("../extensions/content.ts");
	const tomato = FEED_FOODS.find((food) => food.name === "Maximum Tomato")!;
	const line = feedComboLine([tomato, tomato], 100);
	assert.ok(line.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(line.includes("(Kirby)"));
	assert.ok(line.includes("FULL POWER!"));
	const notify = feedComboNotify("Pika", { amount: 200, before: 0, energy: 100 }, [tomato, tomato]);
	assert.ok(notify.includes("MAXIMUM TOMATO MAXIMUM (Kirby)"));
	assert.ok(notify.includes("(+200 energy)"));
	// A single Maximum Tomato is not a combo.
	assert.ok(!feedComboLine([tomato]).includes("MAXIMUM TOMATO MAXIMUM"));
});

test("should use the generic combo for Maximum Tomato plus another food", async () => {
	const { feedComboLine, feedComboNotify, parseFeedFood } = await import("../extensions/content.ts");
	const tomato = parseFeedFood("maximumtomato")!;
	const oran = parseFeedFood("Oran Berry")!;
	const line = feedComboLine([tomato, oran]);
	assert.ok(!line.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(line.includes("🍅"));
	assert.ok(line.includes("🍓"));
	assert.ok(line.includes("double snack!"));
	const notify = feedComboNotify("Pika", { amount: 120, before: 0, energy: 100 }, [tomato, oran]);
	assert.ok(!notify.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(notify.includes("Maximum Tomato + Oran Berry"));
});

test("should shout MAXIMUM TOMATO MAXIMUM via feedPetResult and /pet feed for two Maximum Tomatoes", async () => {
	rmSync(configFile, { force: true });
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	const first = pc.feedPetResult(undefined, parseFeedFood("maximumtomato")!);
	assert.equal(first.combo, false);
	const second = pc.feedPetResult(undefined, parseFeedFood("maximumtomato")!);
	assert.equal(second.combo, true);
	assert.equal(second.amount, 200);
	assert.equal(second.before, 0);
	assert.equal(second.energy, 200);
	assert.deepEqual(
		second.foods.map((f) => f.name),
		["Maximum Tomato", "Maximum Tomato"],
	);
	assert.ok(state.message.includes("🍅🍅"));
	assert.ok(state.message.includes("MAXIMUM TOMATO MAXIMUM (Kirby)"));
	assert.ok(state.message.includes("FULL POWER++!"));
	// Notify path: second /pet feed maximumtomato within the window.
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed maximumtomato", ctx);
	await handlePetCommand("feed maximumtomato", ctx);
	const out = notified[1]!;
	assert.ok(out.includes("MAXIMUM TOMATO MAXIMUM (Kirby)"));
	assert.ok(out.includes("🍅🍅"));
	assert.ok(out.includes("(+200 energy)"));
	assert.ok(out.includes("0 → 200"));
	assert.equal(out.split("\n").length, 1);
});

test("should stack two feeds within 3s into one combo with summed energy", async () => {
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	const first = pc.feedPetResult(undefined, parseFeedFood("berry")!);
	assert.equal(first.combo, false);
	const second = pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
	assert.equal(second.combo, true);
	assert.equal(second.amount, 35);
	assert.equal(second.before, 0);
	assert.equal(second.energy, 35);
	assert.deepEqual(
		second.foods.map((f) => f.name),
		["berry", "Oran Berry"],
	);
	assert.deepEqual(
		second.comboFoods.map((f) => f.name),
		["berry", "Oran Berry"],
	);
	assert.ok(state.message.includes("🍇"));
	assert.ok(state.message.includes("🍓"));
	assert.ok(state.message.includes("double snack!"));
	assert.ok(state.message.includes("berry + Oran Berry"));
});

test("should start fresh outside the combo window", async () => {
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	pc.feedPetResult(undefined, parseFeedFood("berry")!);
	state.lastFeed!.at = Date.now() - 3001;
	const second = pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
	assert.equal(second.combo, false);
	assert.equal(second.amount, 20);
	assert.equal(second.before, 15);
	assert.equal(second.energy, 35);
	assert.ok(state.message.includes("🍓"));
	assert.ok(!state.message.includes("🍇"));
});

test("should combo at exactly 3000ms, the window edge", async () => {
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	// Freeze the clock so the second feed lands exactly 3000 ms after
	// the first; a real clock tick between setting `at` and feeding
	// would make the diff 3001 and flake this edge test.
	const realNow = Date.now;
	const firstAt = 1_700_000_000_000;
	Date.now = () => firstAt;
	try {
		pc.feedPetResult(undefined, parseFeedFood("berry")!);
		Date.now = () => firstAt + 3000;
		const second = pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
		assert.equal(second.combo, true);
		assert.equal(second.amount, 35);
	} finally {
		Date.now = realNow;
	}
});

test("should render the applied amount, not the food nominal, for an explicit-amount combo", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed 30", ctx);
	await handlePetCommand("feed berry", ctx);
	const out = notified[1]!;
	assert.ok(out.includes("(+45 energy)"));
	assert.ok(out.includes("0 \u2192 45"));
});

test("should combo mixed foods and surge combined energy past 100", async () => {
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	pc.feedPetResult(undefined, parseFeedFood("berry")!);
	const mixed = pc.feedPetResult(undefined, parseFeedFood("taco")!);
	assert.equal(mixed.combo, true);
	assert.equal(mixed.amount, 45);
	assert.equal(mixed.energy, 45);
	state.energy = 90;
	state.lastFeed = undefined;
	pc.feedPetResult(undefined, parseFeedFood("berry")!);
	const clamped = pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
	assert.equal(clamped.amount, 35);
	assert.equal(clamped.before, 90);
	assert.equal(clamped.energy, 125);
});

test("should surge Maximum Tomato plus another food past 100 with golden cells", async () => {
	const { pc, state } = await loadFeed();
	const { feedEnergyBar, parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	pc.feedPetResult(undefined, parseFeedFood("maximumtomato")!);
	const second = pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
	assert.equal(second.energy, 120);
	assert.equal(second.amount, 120);
	// 10 base cells + 2 golden surge cells (one per 10 surge energy).
	assert.equal((feedEnergyBar(120).match(/▰/g) ?? []).length, 12);
	assert.equal((feedEnergyBar(100).match(/▰/g) ?? []).length, 10);
	assert.equal(feedEnergyBar(50), "▰".repeat(5) + "▱".repeat(5));
	assert.ok(feedEnergyBar(120).includes("\x1b[38;5;220m"));
});

test("should start fresh after a combo, then combo again", async () => {
	const { pc, state } = await loadFeed();
	const { parseFeedFood } = await import("../extensions/content.ts");
	state.energy = 0;
	state.lastFeed = undefined;
	pc.feedPetResult(undefined, parseFeedFood("berry")!);
	pc.feedPetResult(undefined, parseFeedFood("Oran Berry")!);
	const third = pc.feedPetResult(undefined, parseFeedFood("taco")!);
	assert.equal(third.combo, false);
	assert.equal(third.amount, 30);
	assert.equal(third.before, 35);
	const fourth = pc.feedPetResult(undefined, parseFeedFood("donut")!);
	assert.equal(fourth.combo, true);
	assert.equal(fourth.amount, 50);
	assert.equal(fourth.before, 35); // before the third feed, which started this pair
	assert.equal(fourth.energy, 85);
});

test("should render a combo notify via /pet feed berry then /pet feed oran", async () => {
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: string[] = [];
	const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as never;
	await handlePetCommand("feed berry", ctx);
	await handlePetCommand("feed oran", ctx);
	const out = notified[1]!;
	assert.ok(out.includes("🍇🍓"));
	assert.ok(out.includes("berry + Oran Berry"));
	assert.ok(out.includes("(+35 energy)"));
	assert.ok(out.includes("0 → 35"));
	assert.equal(out.split("\n").length, 1);
});

test("should feed and persist 100 via /pet feed 100", async () => {
	// given energy 0 and no config file
	rmSync(configFile, { force: true });
	const { state } = await loadFeed();
	state.energy = 0;
	state.lastFeed = undefined;
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const ctx = { ui: { notify: () => {} } } as never;
	// when running /pet feed 100, then bare /pet feed from energy 0
	await handlePetCommand("feed 100", ctx);
	assert.equal(state.energy, 100);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 100);
	state.energy = 0;
	state.lastFeed = undefined;
	await handlePetCommand("feed", ctx);
	// then the persisted 100 fed again
	assert.equal(state.energy, 100);
});
