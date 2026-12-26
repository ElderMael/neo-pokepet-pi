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
