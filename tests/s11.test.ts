import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-s11-home-"));
const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-s11-pets-"));
process.env.HOME = homeDir;
process.env.PI_POKEPET_PETDEX_DIR = petsDir;
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
test.after(() => {
	rmSync(homeDir, { recursive: true, force: true });
	rmSync(petsDir, { recursive: true, force: true });
});

function mockCtx(notified: { msg: string; level: string }[]) {
	return {
		hasUi: true,
		ui: {
			notify: (msg: string, level: string) => notified.push({ msg, level }),
			setWidget: () => {},
			setWorkingMessage: () => {},
			setWorkingIndicator: () => {},
			setWorkingVisible: () => {},
			theme: { fg: (_c: string, s: string) => s },
		},
	} as never;
}

test("should reject traversal in /pet uninstall handler", async () => {
	// given a handler ctx and a traversal slug
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const notified: { msg: string; level: string }[] = [];
	// when invoking uninstall itself
	await handlePetCommand("uninstall ../evil", mockCtx(notified));
	// then it reports invalid and deletes nothing outside the pets dir
	assert.equal(notified[0]?.msg, "Invalid pet slug.");
	assert.equal(existsSync(join(petsDir, "..", "evil")), false);
});

test("should persist hide through /pet hide handler", async () => {
	// given a handler ctx
	const { handlePetCommand } = await import("../extensions/commands.ts");
	const stateMod = await import("../extensions/state.ts");
	// when hiding
	await handlePetCommand("hide", mockCtx([]));
	// then visible:false is in state and on disk
	assert.equal(stateMod.state.visible, false);
	assert.equal(stateMod.loadSaved().visible, false);
});

test("should cache terminal-sprite prepare failure in terminal-sprite.ts", () => {
	// given the extracted module
	const src = readFileSync(join(repoRoot, "extensions/terminal-sprite.ts"), "utf8");
	// when locating the catch block
	// then it marks unsupported with its key
	assert.match(
		src,
		/terminalSprite\.unsupported = true;\s*\n\s*terminalSprite\.petKey = \{ slug: pet\.slug, size, cols, fingerprint, zoom \};/,
	);
});

test("should run cli.js smoke: bad slug exits 1", () => {
	// given cli.js
	// when invoked with a traversal slug
	const res = spawnSync(process.execPath, [join(repoRoot, "scripts/cli.js"), "add", "../evil"], { encoding: "utf8" });
	// then it exits 1
	assert.equal(res.status, 1);
});

test("should pick a member of the given array", async () => {
	// given runtime.pick
	const { pick } = await import("../extensions/runtime.ts");
	// when picking
	// then the result is in the array
	assert.ok(["a", "b"].includes(pick(["a", "b"] as const)));
});
