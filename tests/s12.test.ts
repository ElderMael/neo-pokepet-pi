import "./helpers/home.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (args: string[], env: Record<string, string> = {}) =>
	spawnSync(process.execPath, [join(repoRoot, "scripts/cli.js"), ...args], {
		encoding: "utf8",
		env: { ...process.env, ...env },
	});

test("should support cli --help, --version, list and remove", () => {
	// given an isolated pets dir
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-s12-"));
	mkdirSync(join(dir, "boba"), { recursive: true });
	writeFileSync(join(dir, "boba", "pet.json"), "{}");
	// when invoking each command
	// then help/version/list/remove behave
	assert.equal(run(["--help"]).status, 0);
	assert.match(run(["--help"]).stdout, /add <slug>/);
	assert.equal(
		run(["--version"]).stdout.trim(),
		JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version,
	);
	const envKey = "PI_POKEPET_PETDEX_DIR";
	const env: Record<string, string> = {};
	env[envKey] = dir;
	assert.match(run(["list"], env).stdout, /boba/);
	assert.equal(run(["remove", "boba"], env).status, 0);
	assert.equal(run(["list"], env).stdout, "No pets installed.\n");
	rmSync(dir, { recursive: true, force: true });
});

test("should derive /pet help from the command table covering every switch case", async () => {
	// given commands.ts
	const { PET_COMMAND_HELP } = await import("../extensions/commands.ts");
	const src = readFileSync(join(repoRoot, "extensions/commands.ts"), "utf8");
	const cases = [...src.matchAll(/case "([a-z]+)":/g)].map((m) => m[1]!);
	// when checking help coverage
	// then every switch case has a help entry
	for (const c of [...new Set(cases)])
		assert.ok(
			PET_COMMAND_HELP.some((h) => h.cmd === c || h.usage.includes(c)),
			`missing help for ${c}`,
		);
});
