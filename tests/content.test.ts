import "./helpers/home.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("should have messages for the running mood", async () => {
	// given: the content module
	const { MESSAGES } = await import("../extensions/content.ts");

	// when: looking up the running mood
	const lines = MESSAGES.running;

	// then: it has non-empty message lines
	assert.ok(Array.isArray(lines));
	assert.ok(lines.length > 0);
	assert.ok(lines.every((line) => typeof line === "string" && line.length > 0));
});

test("should shout MAXIMUM TOMATO MAXIMUM for two Maximum Tomatoes", async () => {
	const { feedComboLine, feedComboNotify, isMaximumTomato, parseFeedFood } = await import("../extensions/content.ts");
	const tomato = parseFeedFood("maximumtomato")!;
	const clone = { ...tomato };
	assert.ok(isMaximumTomato(tomato));
	assert.ok(isMaximumTomato(clone));
	assert.ok(!isMaximumTomato({ ...tomato, emoji: "🍎" }));
	assert.ok(!isMaximumTomato({ ...tomato, name: "tomato" }));
	const line = feedComboLine([tomato, clone], 100);
	assert.ok(line.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(line.includes("(Kirby)"));
	assert.ok(line.includes("🍅🍅"));
	const notify = feedComboNotify("Pika", { amount: 200, before: 0, energy: 100 }, [tomato, clone]);
	assert.equal(notify.split("\n").length, 1);
	assert.ok(notify.includes("MAXIMUM TOMATO MAXIMUM (Kirby)"));
	assert.ok(notify.includes("(+200 energy)"));
	assert.ok(notify.includes("🔥 0 → 100"));
});

test("should shout only for exactly two Maximum Tomatoes, not three", async () => {
	const { feedComboLine, feedComboNotify, parseFeedFood } = await import("../extensions/content.ts");
	const tomato = parseFeedFood("maximumtomato")!;
	const three = [tomato, { ...tomato }, { ...tomato }];
	const line = feedComboLine(three, 100);
	assert.ok(!line.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(line.includes("double snack!"));
	const notify = feedComboNotify("Pika", { amount: 100, before: 0, energy: 100 }, three);
	assert.ok(!notify.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(notify.includes("Maximum Tomato + Maximum Tomato + Maximum Tomato"));
	// Two tomatos without full energy get no FULL POWER! suffix.
	assert.ok(!feedComboLine([tomato, { ...tomato }], 50).includes("FULL POWER!"));
});

test("should stay generic when a Maximum Tomato pair has a wrong emoji", async () => {
	const { feedComboLine, feedComboNotify, isMaximumTomatoPair, parseFeedFood } = await import(
		"../extensions/content.ts"
	);
	const tomato = parseFeedFood("maximumtomato")!;
	const impostor = { ...tomato, emoji: "🍎" };
	assert.ok(!isMaximumTomatoPair([tomato, impostor]));
	assert.ok(!feedComboLine([tomato, impostor], 100).includes("MAXIMUM TOMATO MAXIMUM"));
	const notify = feedComboNotify("Pika", { amount: 200, before: 0, energy: 100 }, [tomato, impostor]);
	assert.ok(!notify.includes("MAXIMUM TOMATO MAXIMUM"));
	// No energy argument: the shout still fires for a true pair.
	assert.ok(feedComboLine([tomato, { ...tomato }]).includes("MAXIMUM TOMATO MAXIMUM (Kirby)"));
});

test("should use the generic combo for Maximum Tomato plus another food", async () => {
	const { feedComboLine, feedComboNotify, parseFeedFood } = await import("../extensions/content.ts");
	const tomato = parseFeedFood("maximumtomato")!;
	const berry = parseFeedFood("berry")!;
	const line = feedComboLine([tomato, berry]);
	assert.ok(!line.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(line.includes("🍅"));
	assert.ok(line.includes("🍇"));
	assert.ok(line.includes("double snack!"));
	const notify = feedComboNotify("Pika", { amount: 115, before: 0, energy: 100 }, [tomato, berry]);
	assert.ok(!notify.includes("MAXIMUM TOMATO MAXIMUM"));
	assert.ok(notify.includes("Maximum Tomato + berry"));
	assert.ok(notify.includes("(+115 energy)"));
});

test("should list both foods in a generic combo line and notify", async () => {
	const { feedComboLine, feedComboNotify, parseFeedFood } = await import("../extensions/content.ts");
	const berry = parseFeedFood("berry")!;
	const oran = parseFeedFood("Oran Berry")!;
	const line = feedComboLine([berry, oran], 35);
	assert.ok(line.includes("🍇"));
	assert.ok(line.includes("🍓"));
	assert.ok(line.includes("double snack!"));
	assert.ok(line.includes("berry + Oran Berry"));
	assert.ok(!line.includes("FULL POWER!"));
	assert.ok(feedComboLine([berry, oran], 100).includes("FULL POWER!"));
	const notify = feedComboNotify("Pika", { amount: 35, before: 0, energy: 35 }, [berry, oran]);
	assert.equal(notify.split("\n").length, 1);
	assert.ok(notify.includes("🍇🍓"));
	assert.ok(notify.includes("berry + Oran Berry"));
	assert.ok(notify.includes("(+35 energy)"));
	assert.ok(notify.includes("0 → 35"));
});

test("should have messages for every mood", async () => {
	// given: the content module
	const { MESSAGES } = await import("../extensions/content.ts");

	// when: checking every mood key
	const moods = Object.keys(MESSAGES);

	// then: each mood has non-empty message lines
	assert.ok(moods.length > 0);
	for (const mood of moods) {
		assert.ok(MESSAGES[mood as keyof typeof MESSAGES].length > 0, `MESSAGES.${mood} is empty`);
	}
});
