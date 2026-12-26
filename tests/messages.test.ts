import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-messages-home-"));
process.env.HOME = homeDir;
const configFile = join(homeDir, ".pi", "agent", "neopokepetpi.json");
mkdirSync(join(homeDir, ".pi", "agent"), { recursive: true });
test.after(() => rmSync(homeDir, { recursive: true, force: true }));

async function load() {
	const config = await import("../extensions/config.ts");
	const content = await import("../extensions/content.ts");
	const pc = await import("../extensions/pet-controller.ts");
	const { state } = await import("../extensions/state.ts");
	const { runtime } = await import("../extensions/runtime.ts");
	return { config, content, pc, state, runtime };
}

function writePack(pack: unknown) {
	writeFileSync(configFile, JSON.stringify({ messages: { pets: pack } }));
}

const PIKA_PACK = {
	mood: { idle: ["pika idle"], happy: ["pika happy"] },
	workingVoices: ["pika voice"],
	time: { morning: ["pika morning"], afternoon: ["pika afternoon"] },
	intent: { test: { run: ["pika running"], ok: ["pika ok"], fail: ["pika fail"] } },
};

test("should override mood, time and intent only for the pack slug", async () => {
	// given a pikachu pack and a charmander-only check
	writePack({ pikachu: PIKA_PACK });
	const { config, content, state } = await load();
	config.clearConfigCache();
	// when resolving for pikachu, then for charmander
	const pika = config.loadConfig().messages.pets.pikachu;
	const char = config.loadConfig().messages.pets.charmander;
	state.energy = 100;
	// then pikachu uses the pack and charmander uses generic
	assert.deepEqual(content.moodLines("happy", pika), ["pika happy"]);
	assert.deepEqual(content.moodLines("happy", char), content.MESSAGES.happy);
	assert.deepEqual(content.timeLines("morning", pika), ["pika morning"]);
	assert.deepEqual(content.timeLines("morning", char), content.TIME_LINES.morning);
	assert.equal(content.intentRun("test", pika), "pika running");
	assert.deepEqual(content.intentOk("test", pika), ["pika ok"]);
	assert.deepEqual(content.intentFail("test", pika), ["pika fail"]);
	assert.equal(content.intentRun("test", char), content.INTENT_RUN.test);
	assert.deepEqual(content.intentOk("test", char), content.INTENT_OK.test);
});

test("should fall back to generic for an unknown slug", async () => {
	// given only a pikachu pack
	writePack({ pikachu: PIKA_PACK });
	const { config, content } = await load();
	config.clearConfigCache();
	// when resolving with no pack for an unknown slug
	// then every resolver returns the generic table
	assert.deepEqual(content.moodLines("idle"), content.MESSAGES.idle);
	assert.deepEqual(content.timeLines("evening"), content.TIME_LINES.evening);
	assert.equal(content.intentRun("test"), content.INTENT_RUN.test);
	assert.deepEqual(content.intentOk("test"), content.INTENT_OK.test);
	assert.deepEqual(content.intentFail("test"), content.INTENT_FAIL.test);
});

test("should fall through empty arrays to generic per field", async () => {
	// given a pack with empty mood, time, voices and intent arrays
	writePack({
		pikachu: {
			mood: { idle: [], happy: ["only happy"] },
			workingVoices: [],
			time: { morning: [] },
			intent: { test: { run: [], ok: [], fail: [] } },
		},
	});
	const { config, content } = await load();
	config.clearConfigCache();
	const pack = config.loadConfig().messages.pets.pikachu;
	// when resolving each field
	// then empty fields use generic while non-empty fields use the pack
	assert.deepEqual(content.moodLines("idle", pack), content.MESSAGES.idle);
	assert.deepEqual(content.moodLines("happy", pack), ["only happy"]);
	assert.deepEqual(content.timeLines("morning", pack), content.TIME_LINES.morning);
	assert.equal(content.intentRun("test", pack), content.INTENT_RUN.test);
	assert.deepEqual(content.intentOk("test", pack), content.INTENT_OK.test);
	const seen = new Set(Array.from({ length: 20 }, () => content.workingMessage("pikachu", "working", undefined, pack)));
	assert.ok(!seen.has(""));
	assert.ok([...seen].every((line) => line.length > 0));
});

test("should use workingVoices from a pack, else WORKING_BASE plus generic voice", async () => {
	// given a pack voice and an empty pack
	const { content } = await load();
	// when picking working lines with and without the pack voice
	const packed = new Set(
		Array.from({ length: 40 }, () =>
			content.workingMessage("pikachu", "working", undefined, { workingVoices: ["custom voice"] }),
		),
	);
	const generic = new Set(
		Array.from({ length: 40 }, () =>
			content.workingMessage("unknown-mon", "working", undefined, { workingVoices: [] }),
		),
	);
	// then the pack voice appears and empty falls back to a generic voice
	assert.ok(packed.has("custom voice"));
	assert.ok(generic.has("zapping the rough edges clean"));
	assert.ok(!generic.has("custom voice"));
});

test("should wrap a bare intent run string and bound slugs in resolveConfig", async () => {
	// given intent run as a string and an overlong slug
	const { config } = await load();
	const resolved = config.resolveConfig({
		messages: { pets: { pikachu: { intent: { test: { run: "run me", ok: ["ok"] } } }, ["x".repeat(65)]: {} } },
	});
	// when resolving
	// then run is an array and the overlong slug is dropped
	assert.deepEqual(resolved.messages.pets.pikachu?.intent?.test?.run, ["run me"]);
	assert.equal(Object.keys(resolved.messages.pets).length, 1);
});

test("should pick pack lines in idlePool and setMood for the active slug", async () => {
	// given pikachu active, high energy, and a single-line pack
	writePack({
		pikachu: {
			mood: { idle: ["only idle"], happy: ["only happy"] },
			time: { morning: ["t"], afternoon: ["t"], evening: ["t"], latenight: ["t"], weekend: ["t"] },
		},
	});
	const { config, pc, state } = await load();
	config.clearConfigCache();
	state.style = "ascii";
	state.asciiPetKey = "pikachu";
	state.energy = 100;
	// when building the idle pool and setting happy
	const pool = pc.idlePool();
	pc.setMood("happy");
	// then the pack idle line replaces generic and happy is the pack line
	assert.ok(pool.includes("only idle"));
	assert.ok(!pool.includes("just vibing"));
	assert.equal(state.message, "only happy");
});

test("should use imagePetSlug for the pack and fall back to generic", async () => {
	// given an image pack for boba and a pikachu pack
	writePack({ boba: { mood: { happy: ["boba happy"] } }, pikachu: { mood: { happy: ["pika happy"] } } });
	const { config, pc, state } = await load();
	config.clearConfigCache();
	state.style = "image";
	state.imagePetSlug = "boba";
	// when setting happy for the image pet
	pc.setMood("happy");
	// then the image slug pack wins over the ascii pack
	assert.equal(state.message, "boba happy");
	// when the image slug is unknown, then generic returns
	state.imagePetSlug = "unknown-pet";
	pc.setMood("happy");
	assert.ok((await import("../extensions/content.ts")).MESSAGES.happy.includes(state.message));
});

test("should use the pack workingVoices in setWorkingLine", async () => {
	// given a ctx mock and a pack voice
	writePack({ pikachu: { workingVoices: ["line voice"] } });
	const { config, pc, runtime, state } = await load();
	config.clearConfigCache();
	state.style = "ascii";
	state.asciiPetKey = "pikachu";
	const lines: string[] = [];
	runtime.ctxRef = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext API name
		hasUI: true,
		ui: {
			setWorkingMessage: (line?: string) => lines.push(line ?? ""),
			theme: { fg: (_: string, text: string) => text },
		},
	} as never;
	// when setting a working line 40 times
	for (let i = 0; i < 40; i++) pc.setWorkingLine("working");
	// then the pack voice appears among the lines
	assert.ok(lines.includes("line voice"));
	runtime.ctxRef = undefined;
});

test("should wire index.ts intent lines through pet-controller helpers", async () => {
	// given the extension entry source
	const { readFileSync } = await import("node:fs");
	const src = readFileSync("extensions/index.ts", "utf8");
	// when inspecting its intent call sites
	// then index uses the pack-aware helpers, not the generic tables
	assert.match(src, /intentRunLine\(/);
	assert.match(src, /intentOkLines\(/);
	assert.match(src, /intentFailLines\(/);
	assert.ok(!/INTENT_RUN|INTENT_OK|INTENT_FAIL/.test(src));
});

test("should use generic intent lines end-to-end for an unknown slug", async () => {
	// given a pikachu pack and unknown ascii and image slugs
	writePack({ pikachu: { intent: { test: { run: ["pika running"], ok: ["pika ok"], fail: ["pika fail"] } } } });
	const { config, content, pc, state } = await load();
	config.clearConfigCache();
	state.style = "ascii";
	state.asciiPetKey = "unknown-mon";
	// when resolving intent lines for the unknown ascii slug
	assert.equal(pc.intentRunLine("test"), content.INTENT_RUN.test);
	assert.deepEqual(pc.intentOkLines("test"), content.INTENT_OK.test);
	assert.deepEqual(pc.intentFailLines("test"), content.INTENT_FAIL.test);
	// when resolving for an unknown image slug, then generic returns
	state.style = "image";
	state.imagePetSlug = "no-such-pet";
	assert.equal(pc.intentRunLine("test"), content.INTENT_RUN.test);
	assert.deepEqual(pc.intentOkLines("test"), content.INTENT_OK.test);
	assert.deepEqual(pc.intentFailLines("test"), content.INTENT_FAIL.test);
});

test("should fall through empty intent arrays end-to-end for the active slug", async () => {
	// given a pikachu pack with empty intent arrays
	writePack({ pikachu: { intent: { test: { run: [], ok: [], fail: [] } } } });
	const { config, content, pc, state } = await load();
	config.clearConfigCache();
	state.style = "ascii";
	state.asciiPetKey = "pikachu";
	// when resolving intent lines for pikachu
	// then empty arrays fall through to generic
	assert.equal(pc.intentRunLine("test"), content.INTENT_RUN.test);
	assert.deepEqual(pc.intentOkLines("test"), content.INTENT_OK.test);
	assert.deepEqual(pc.intentFailLines("test"), content.INTENT_FAIL.test);
});
