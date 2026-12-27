import "./helpers/home.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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

test("should import the HOME helper before any static extension import", () => {
	// given every tests/*.test.ts file (parallel node --test children
	// capture homedir() at extension import time, so a file that
	// imports an extension first races on the real ~/.pi/agent)
	const testsDir = dirname(fileURLToPath(import.meta.url));
	const files = readdirSync(testsDir).filter((f) => f.endsWith(".test.ts"));
	assert.ok(files.length > 0);
	for (const file of files) {
		const lines = readFileSync(join(testsDir, file), "utf8").split("\n");
		const homeIdx = lines.findIndex((l) => l.includes('helpers/home.ts"'));
		const extIdx = lines.findIndex((l) => l.includes('from "../extensions/'));
		// then the helper is imported, and before any static extension import
		assert.notEqual(homeIdx, -1, `${file} must import tests/helpers/home.ts`);
		if (extIdx !== -1) assert.ok(homeIdx < extIdx, `${file} imports an extension before helpers/home.ts`);
	}
});
