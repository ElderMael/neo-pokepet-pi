import "./helpers/home.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { saveState, state } from "../extensions/state.ts";
import { isolatedHomeDir, isolateHome } from "./helpers/home.ts";

test("should isolate HOME before static extension import-time captures", () => {
	// given home.ts imported first, so state.ts captured the isolated HOME
	// when it was statically imported above
	// when saving state
	state.visible = true;
	saveState();
	// then state is written under the isolated HOME, not the real one
	assert.equal(process.env.HOME, isolatedHomeDir);
	assert.equal(homedir(), isolatedHomeDir);
	assert.ok(existsSync(join(isolatedHomeDir, ".pi", "agent", "pokepet-state.json")));
});

test("should isolate HOME before extension import-time captures", async () => {
	// given a fresh isolated HOME
	const homeDir = isolateHome("neo-pokepet-pi-isolation-");
	// when importing state.ts after setting HOME
	const mod = await import("../extensions/state.ts");
	mod.state.visible = true;
	mod.saveState();
	// then HOME/homedir follow the fresh isolated HOME, and state.ts
	// (already statically imported, capturing isolatedHomeDir) still writes
	assert.equal(process.env.HOME, homeDir);
	assert.equal(homedir(), homeDir);
	assert.ok(existsSync(join(isolatedHomeDir, ".pi", "agent", "pokepet-state.json")));
});
