import "./helpers/home.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("should complete /pet subcommands and aliases", async () => {
	// given the /pet argument completer
	const { getPetArgumentCompletions } = await import("../extensions/commands.ts");
	// when completing an empty and a partial first argument
	// then every subcommand (and alias) is offered, filtered by prefix
	const all = getPetArgumentCompletions("");
	assert.ok(all?.length);
	assert.ok(all.some((item) => item.value === "style"));
	assert.ok(all.some((item) => item.value === "repair"));
	assert.deepEqual(
		getPetArgumentCompletions("st")?.map((item) => item.value),
		["style", "stats", "status"],
	);
	assert.equal(getPetArgumentCompletions("zzz"), null);
});

test("should complete first argument with the full /pet argument string", async () => {
	// given the /pet argument completer
	const { getPetArgumentCompletions } = await import("../extensions/commands.ts");
	// when completing a second-level argument
	// then values carry the subcommand, so pi's whole-string replacement works
	assert.deepEqual(
		getPetArgumentCompletions("style as")?.map((item) => item.value),
		["style ascii"],
	);
	assert.deepEqual(
		getPetArgumentCompletions("style ")?.map((item) => item.value),
		["style ascii", "style image", "style terminal"],
	);
	assert.deepEqual(
		getPetArgumentCompletions("size l")?.map((item) => item.value),
		["size large"],
	);
	assert.deepEqual(
		getPetArgumentCompletions("dialog ab")?.map((item) => item.value),
		["dialog above", "dialog aboveEditor"],
	);
	assert.deepEqual(
		getPetArgumentCompletions("zoom 1.")?.map((item) => item.value),
		[
			"zoom 1.0",
			"zoom 1.1",
			"zoom 1.2",
			"zoom 1.3",
			"zoom 1.4",
			"zoom 1.5",
			"zoom 1.6",
			"zoom 1.7",
			"zoom 1.8",
			"zoom 1.9",
		],
	);
	assert.deepEqual(
		getPetArgumentCompletions("limit w")?.map((item) => item.value),
		["limit week", "limit weekly", "limit wk"],
	);
	// aliases resolve to their command's completions
	assert.deepEqual(
		getPetArgumentCompletions("limits 5")?.map((item) => item.value),
		["limits 5h", "limits 5hr"],
	);
});

test("should not complete free-form or second arguments", async () => {
	// given the /pet argument completer
	const { getPetArgumentCompletions } = await import("../extensions/commands.ts");
	// when completing a command with no fixed vocabulary, or a later token
	// then no suggestions are offered
	assert.equal(getPetArgumentCompletions("nick "), null);
	assert.equal(getPetArgumentCompletions("limit 5h "), null);
	assert.equal(getPetArgumentCompletions("unknown x"), null);
});
