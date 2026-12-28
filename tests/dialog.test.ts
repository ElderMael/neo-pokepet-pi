import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { isolateHome } from "./helpers/home.ts";

const homeDir = isolateHome("neo-pokepet-pi-dialog-home-");
process.env.PI_POKEPET_SESSIONS_DIR = join(homeDir, "sessions");
const configFile = join(homeDir, ".pi", "agent", "neopokepetpi.json");
mkdirSync(join(homeDir, ".pi", "agent"), { recursive: true });

test("should map every /pet dialog token to both axes", async () => {
	// given tokens for each axis value
	const { parseDialogPreset } = await import("../extensions/dialog.ts");
	// when parsing them
	// then placement and position are set together
	assert.deepEqual(parseDialogPreset("above"), { placement: "aboveEditor", position: "above" });
	assert.deepEqual(parseDialogPreset("below"), { placement: "belowEditor", position: "below" });
	assert.deepEqual(parseDialogPreset("left"), { placement: "belowEditor", position: "left" });
	assert.deepEqual(parseDialogPreset("right"), { placement: "belowEditor", position: "right" });
	assert.deepEqual(parseDialogPreset("aboveEditor"), { placement: "aboveEditor", position: "above" });
	assert.deepEqual(parseDialogPreset("belowEditor"), { placement: "belowEditor", position: "below" });
	assert.deepEqual(parseDialogPreset(" LEFT "), { placement: "belowEditor", position: "left" });
	assert.equal(parseDialogPreset("sideways"), null);
	assert.equal(parseDialogPreset(""), null);
});

test("should persist both axes and preserve other fields", async () => {
	// given a config with feed.amount 55
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 55 } }));
	const { setDialog } = await import("../extensions/dialog.ts");
	// when setting right
	const result = setDialog("right", configFile);
	// then both axes persisted, other fields kept
	assert.deepEqual(result, { placement: "belowEditor", position: "right" });
	const saved = JSON.parse(readFileSync(configFile, "utf8"));
	assert.equal(saved.dialog.placement, "belowEditor");
	assert.equal(saved.dialog.position, "right");
	assert.equal(saved.feed.amount, 55);
});

test("should not write on an unknown dialog token", async () => {
	// given feed.amount 42 with a pinned mtime
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 42 } }));
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	const { setDialog } = await import("../extensions/dialog.ts");
	// when setting sideways
	assert.equal(setDialog("sideways", configFile), null);
	// then the file is untouched
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 42);
});

test("should order pet and status lines by position", async () => {
	// given pet art and status lines
	const { orderPetLines } = await import("../extensions/dialog.ts");
	// when ordering above and below
	// then above puts status first and below keeps pet first
	assert.deepEqual(orderPetLines(["pet"], ["status", "meter"], "above"), ["status", "meter", "pet"]);
	assert.deepEqual(orderPetLines(["pet"], ["status", "meter"], "below"), ["pet", "status", "meter"]);
});

test("should join status beside pet art for left and right", async () => {
	// given short and long status lines with pet art
	const { orderPetLines, joinSideBySide } = await import("../extensions/dialog.ts");
	// when joining left and right
	const left = orderPetLines(["A", "B"], ["status", "meter"], "left");
	const right = orderPetLines(["A", "B"], ["status", "meter"], "right");
	// then status is padded beside the art, and both sides keep every row
	assert.deepEqual(left, ["status  A", "meter   B"]);
	assert.deepEqual(right, ["A  status", "B  meter"]);
	assert.deepEqual(joinSideBySide(["x"], ["1", "2", "3"]), ["x  1", "   2", "   3"]);
});

test("should pad ANSI lines by visible width, not escape length", async () => {
	// given coloured status lines
	const { c } = await import("../extensions/colors.ts");
	const { joinSideBySide } = await import("../extensions/dialog.ts");
	// when joining
	const joined = joinSideBySide([c(84, "hi"), c(84, "longer")], ["A", "B"]);
	// then the right column starts at the same visible column
	assert.equal(joined[0], `${c(84, "hi")}      A`);
	assert.equal(joined[1], `${c(84, "longer")}  B`);
});

test("should render every placement x position combo via render()", async () => {
	// given a stubbed UI capturing setWidget, ASCII style, and a message
	const { render } = await import("../extensions/render.ts");
	const { runtime } = await import("../extensions/runtime.ts");
	const { state } = await import("../extensions/state.ts");
	const { saveConfig, loadConfig } = await import("../extensions/config.ts");
	state.style = "ascii";
	state.visible = true;
	state.message = "hello dialog";
	const captured: { opts?: { placement?: string }; lines: string[] }[] = [];
	// biome-ignore lint/suspicious/noExplicitAny: capture setWidget factory
	(runtime as any).ctxRef = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		hasUI: true,
		model: { provider: "anthropic" },
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		modelRegistry: { isUsingOAuth: () => true },
		ui: {
			setWidget: (_key: string, factory: () => { render: (w: number) => string[] }, opts?: { placement?: string }) => {
				captured.push({ opts, lines: factory().render(80) });
			},
		},
	};
	// when rendering each combo
	for (const placement of ["aboveEditor", "belowEditor"] as const) {
		for (const position of ["above", "below", "left", "right"] as const) {
			const config = loadConfig(configFile);
			config.dialog = { placement, position };
			// L5: `auto` hides windows with no polled/last-good data, so
			// force the meter on to test placement, not limit visibility.
			config.bars.enabled = true;
			saveConfig(config, configFile);
			runtime.lastRendered = "";
			captured.length = 0;
			render();
			// then setWidget used the config placement and kept status + meter
			const last = captured.at(-1);
			assert.equal(last?.opts?.placement, placement, `${placement}/${position}`);
			const text = last?.lines.join("\n") ?? "";
			assert.ok(text.includes("hello dialog"), `${placement}/${position} keeps status`);
			assert.ok(text.includes("5h") && text.includes("wk"), `${placement}/${position} keeps meter`);
			if (position === "above") assert.ok(last?.lines[0]?.includes("hello dialog"), "above puts status first");
			if (position === "below") assert.ok(!last?.lines[0]?.includes("hello dialog"), "below keeps pet first");
			if (position === "left" || position === "right")
				assert.ok(
					last?.lines.some((line) => line.includes("hello dialog") && line.length > 10),
					"side keeps status",
				);
		}
	}
});

test("should stack status before the image only for native above", async () => {
	// given a native frame and status
	const { buildNativePetWidget, setNativeImageCapabilitiesForTests } = await import("../extensions/petdex-widget.ts");
	const sharp = (await import("sharp")).default;
	const png = await sharp({
		create: { width: 9, height: 9, channels: 4, background: { r: 255, g: 255, b: 0, alpha: 1 } },
	})
		.png()
		.toBuffer();
	const frame = { base64: png.toString("base64"), filename: "idle-0.png", width: 9, height: 9 };
	setNativeImageCapabilitiesForTests({ images: "kitty", trueColor: true, hyperlinks: true });
	const above = buildNativePetWidget({
		frame,
		imageId: 1,
		size: "small",
		statusLines: ["STATUS"],
		meterLine: "METER",
		position: "above",
	})
		.render(80)
		.join("\n");
	const below = buildNativePetWidget({
		frame,
		imageId: 1,
		size: "small",
		statusLines: ["STATUS"],
		meterLine: "METER",
		position: "below",
	})
		.render(80)
		.join("\n");
	const left = buildNativePetWidget({
		frame,
		imageId: 1,
		size: "small",
		statusLines: ["STATUS"],
		meterLine: "METER",
		position: "left",
	})
		.render(80)
		.join("\n");
	// then above puts status before the image; left shares the image's first row
	assert.ok(above.indexOf("STATUS") < above.indexOf("\x1b_G"), "above stacks status first");
	assert.ok(below.indexOf("STATUS") > below.indexOf("\x1b_G"), "below stacks status after");
	assert.ok(left.indexOf("STATUS") < left.indexOf("\x1b_G"), "native left shares the first row");
	assert.ok(left.split("\n")[0]?.includes("STATUS"), "left status on image row");
	// then the image sits beside the text, not at the far right edge
	const beforeImage = left.split("\n")[0]?.split("\x1b_G")[0] ?? "";
	assert.ok(beforeImage.length <= 20, `left image contained beside text (got ${beforeImage.length})`);
	const right = buildNativePetWidget({
		frame,
		imageId: 1,
		size: "small",
		statusLines: ["STATUS"],
		meterLine: "METER",
		position: "right",
	})
		.render(80)
		.join("\n");
	assert.ok(right.split("\n")[0]?.includes("STATUS"), "right status on image row");
});

test("should re-render native and sprite when only placement changes, and distinguish left from right", async () => {
	// given a terminal sprite with both native and ANSI frames, captured setWidget calls
	const { render } = await import("../extensions/render.ts");
	const { runtime, widgetColumns } = await import("../extensions/runtime.ts");
	const { state } = await import("../extensions/state.ts");
	const { terminalSprite } = await import("../extensions/terminal-sprite.ts");
	const { setNativeImageCapabilitiesForTests } = await import("../extensions/petdex-widget.ts");
	const { saveConfig, loadConfig } = await import("../extensions/config.ts");
	const sharp = (await import("sharp")).default;
	setNativeImageCapabilitiesForTests({ images: "kitty", trueColor: true, hyperlinks: true });
	const png = await sharp({
		create: { width: 9, height: 9, channels: 4, background: { r: 255, g: 255, b: 0, alpha: 1 } },
	})
		.png()
		.toBuffer();
	const frame = { base64: png.toString("base64"), filename: "idle-0.png", width: 9, height: 9 };
	state.style = "terminal";
	state.visible = true;
	state.message = "hi dialog";
	state.mood = "idle";
	state.frameIdx = 0;
	state.imagePetSlug = "test-pet";
	state.size = "small";
	terminalSprite.petKey = { slug: "test-pet", size: "small", cols: widgetColumns(), fingerprint: "", zoom: 1.0 };
	terminalSprite.nativePet = { frames: { idle: [frame] } } as never;
	terminalSprite.ansiPet = { frames: { idle: [["ART"]] } } as never;
	const captured: { opts?: { placement?: string }; lines: string[] }[] = [];
	// biome-ignore lint/suspicious/noExplicitAny: capture setWidget factory
	(runtime as any).ctxRef = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		hasUI: true,
		ui: {
			setWidget: (_key: string, factory: () => { render: (w: number) => string[] }, opts?: { placement?: string }) => {
				captured.push({ opts, lines: factory().render(80) });
			},
		},
	};
	const setDialogConfig = (placement: string, position: string) => {
		const config = loadConfig(configFile);
		config.dialog = { placement, position } as never;
		saveConfig(config, configFile);
	};
	// when rendering native, then only changing placement, then left, then right
	setDialogConfig("belowEditor", "below");
	runtime.lastRendered = "";
	captured.length = 0;
	render();
	const nativeFirst = captured.length;
	render();
	// then a repeat with no change is a no-op, but a placement-only change re-renders
	assert.equal(captured.length, nativeFirst, "native repeat is cached");
	setDialogConfig("aboveEditor", "below");
	render();
	assert.equal(captured.length, nativeFirst + 1, "native placement-only change re-renders");
	assert.equal(captured.at(-1)?.opts?.placement, "aboveEditor");
	terminalSprite.nativePet = undefined;
	setDialogConfig("belowEditor", "left");
	captured.length = 0;
	runtime.lastRendered = "";
	render();
	const leftLines = captured.at(-1)?.lines ?? [];
	setDialogConfig("belowEditor", "right");
	render();
	const rightLines = captured.at(-1)?.lines ?? [];
	// then sprite left puts status before art and right puts art before status
	assert.ok(leftLines[0]?.indexOf("hi dialog") < leftLines[0]?.indexOf("ART"), "sprite left: status first");
	assert.ok(rightLines[0]?.indexOf("ART") < rightLines[0]?.indexOf("hi dialog"), "sprite right: art first");
	terminalSprite.ansiPet = undefined;
	terminalSprite.petKey = undefined;
	state.style = "ascii";
});

test("should set left and right via handlePetCommand and persist both axes", async () => {
	// given a terminal sprite, captured setWidget calls and notifications
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const { widgetColumns } = await import("../extensions/runtime.ts");
	const { state } = await import("../extensions/state.ts");
	const { terminalSprite } = await import("../extensions/terminal-sprite.ts");
	state.style = "terminal";
	state.visible = true;
	state.message = "hi handler";
	state.mood = "idle";
	state.frameIdx = 0;
	state.imagePetSlug = "test-pet";
	state.size = "small";
	terminalSprite.petKey = { slug: "test-pet", size: "small", cols: widgetColumns(), fingerprint: "", zoom: 1.0 };
	terminalSprite.ansiPet = { frames: { idle: [["ART"]] } } as never;
	terminalSprite.nativePet = undefined;
	const captured: { opts?: { placement?: string }; lines: string[] }[] = [];
	const notified: { msg: string; level: string }[] = [];
	const ctx = {
		// biome-ignore lint/style/useNamingConvention: ExtensionContext shape
		hasUI: true,
		ui: {
			notify: (msg: string, level: string) => notified.push({ msg, level }),
			setWidget: (_key: string, factory: () => { render: (w: number) => string[] }, opts?: { placement?: string }) => {
				captured.push({ opts, lines: factory().render(80) });
			},
		},
	} as never;
	// when handling /pet dialog left, then /pet dialog right
	await handlePetCommand("dialog left", ctx);
	const leftSaved = JSON.parse(readFileSync(configFile, "utf8"));
	const leftLines = captured.at(-1)?.lines ?? [];
	await handlePetCommand("dialog right", ctx);
	const rightSaved = JSON.parse(readFileSync(configFile, "utf8"));
	const rightLines = captured.at(-1)?.lines ?? [];
	// then both axes persisted and the rendered order flipped
	assert.deepEqual(
		{ placement: leftSaved.dialog.placement, position: leftSaved.dialog.position },
		{
			placement: "belowEditor",
			position: "left",
		},
	);
	assert.deepEqual(
		{ placement: rightSaved.dialog.placement, position: rightSaved.dialog.position },
		{
			placement: "belowEditor",
			position: "right",
		},
	);
	assert.ok(leftLines[0]?.indexOf("hi handler") < leftLines[0]?.indexOf("ART"), "handler left: status first");
	assert.ok(rightLines[0]?.indexOf("ART") < rightLines[0]?.indexOf("hi handler"), "handler right: art first");
	assert.equal(notified.at(-1)?.level, "info");
	terminalSprite.ansiPet = undefined;
	terminalSprite.petKey = undefined;
	state.style = "ascii";
});

test("should reject prototype keys and use a null-prototype preset table", async () => {
	// given a config with feed.amount 42 and a pinned mtime
	writeFileSync(configFile, JSON.stringify({ feed: { amount: 42 } }));
	const when = new Date(2000, 0, 1);
	utimesSync(configFile, when, when);
	const { DIALOG_PRESETS, parseDialogPreset, setDialog } = await import("../extensions/dialog.ts");
	// when parsing prototype names and setting constructor
	const results = ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"].map(parseDialogPreset);
	// then every prototype key is unknown, the table has no prototype, and nothing was written
	assert.deepEqual(results, [null, null, null, null, null]);
	assert.equal(Object.getPrototypeOf(DIALOG_PRESETS), null);
	assert.equal(DIALOG_PRESETS.constructor, undefined);
	assert.equal(setDialog("constructor", configFile), null);
	assert.equal(JSON.parse(readFileSync(configFile, "utf8")).feed.amount, 42);
});

test("should measure visible width ignoring OSC8 and kitty sequences", async () => {
	// given OSC8 (BEL and ST), kitty (ST and BEL) and plain CSI sequences
	const { visibleWidth } = await import("../extensions/dialog.ts");
	// when measuring each wrapped word
	// then only the visible word counts
	assert.equal(visibleWidth("\x1b]8;;https://example.test\x07link\x1b]8;;\x07"), 4);
	assert.equal(visibleWidth("\x1b]8;;https://example.test\x1b\\link\x1b]8;;\x1b\\"), 4);
	assert.equal(visibleWidth("\x1b_Ga=T,f=100;AAAA\x1b\\hi"), 2);
	assert.equal(visibleWidth("\x1b_Gi=1,f=100;AAA\x07hi"), 2);
	assert.equal(visibleWidth("\x1b[31mhi\x1b[0m"), 2);
	assert.equal(visibleWidth("\x1b]0;title\x1b\\hi"), 2);
});

test("should measure petdex visible width ignoring OSC8 and kitty sequences", async () => {
	// given OSC8 and kitty sequences in petdex-renderer helpers
	const { stripAnsi, visibleWidth } = await import("../extensions/petdex-renderer.ts");
	// when stripping and measuring
	// then only the visible word counts
	assert.equal(stripAnsi("\x1b]8;;https://example.test\x1b\\link\x1b]8;;\x1b\\"), "link");
	assert.equal(visibleWidth("\x1b_Ga=T,f=100;AAAA\x1b\\hi"), 2);
});
