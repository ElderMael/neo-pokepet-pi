import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isolateHome } from "./helpers/home.ts";

test("should isolate HOME before extension import-time captures", async () => {
	// given a fresh isolated HOME
	const homeDir = isolateHome("neo-pokepet-pi-isolation-");
	// when importing state.ts after setting HOME
	const mod = await import("../extensions/state.ts");
	mod.state.visible = true;
	mod.saveState();
	// then state is written under the isolated HOME, not the real one
	assert.equal(process.env.HOME, homeDir);
	assert.equal(homedir(), homeDir);
	assert.ok(existsSync(join(homeDir, ".pi", "agent", "pokepet-state.json")));
});
