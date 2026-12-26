import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const homeDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-home-"));
process.env.HOME = homeDir;
const petsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-pets-"));
process.env.PI_POKEPET_PETDEX_DIR = petsDir;

test.after(() => {
	rmSync(homeDir, { recursive: true, force: true });
	rmSync(petsDir, { recursive: true, force: true });
});

async function loadHandler() {
	const notifications: { msg: string; level: string }[] = [];
	let handler: ((args: string, ctx: unknown) => Promise<unknown>) | undefined;
	const mod = await import("../extensions/index.ts");
	mod.default({
		on: () => undefined,
		registerCommand: (_name: string, opts: { handler: typeof handler }) => {
			handler = opts.handler;
		},
	} as never);
	const ctx = { ui: { notify: (msg: string, level: string) => notifications.push({ msg, level }) } };
	assert.ok(handler);
	return { handler: handler!, ctx, notifications };
}

test("should reject traversal slugs in /pet uninstall", async () => {
	// given a sibling file that `..` would delete
	const victim = join(dirname(petsDir), "victim.txt");
	writeFileSync(victim, "keep");
	const { handler, ctx, notifications } = await loadHandler();
	// when uninstalling with a traversal slug
	await handler("uninstall ..", ctx);
	// then nothing is deleted and the error is reported
	assert.ok(existsSync(victim));
	assert.equal(notifications.at(-1)?.level, "error");
	rmSync(victim, { force: true });
});

test("should delete only a validated pet dir in /pet uninstall", async () => {
	// given an installed pet dir
	const target = join(petsDir, "boba");
	mkdirSync(target, { recursive: true });
	writeFileSync(join(target, "pet.json"), "{}");
	const { handler, ctx } = await loadHandler();
	// when uninstalling it
	await handler("uninstall boba", ctx);
	// then only that dir is gone
	assert.ok(!existsSync(target));
	assert.ok(existsSync(petsDir));
});

test("should accept only digit, >= 2, non-self pids in /pet kill", async () => {
	const { isValidKillPid } = await import("../extensions/index.ts");
	// given pid and ppid
	// when validating kill arguments
	// then only safe pids pass
	assert.equal(isValidKillPid("2", 100, 101), 2);
	assert.equal(isValidKillPid("0", 100, 101), null);
	assert.equal(isValidKillPid("-1", 100, 101), null);
	assert.equal(isValidKillPid("1abc", 100, 101), null);
	assert.equal(isValidKillPid("100", 100, 101), null);
	assert.equal(isValidKillPid("101", 100, 101), null);
	assert.equal(isValidKillPid("1", 100, 101), null);
});

test("should reject 0, 1abc and self pid through the /pet kill handler", async () => {
	const { handler, ctx, notifications } = await loadHandler();
	// when killing unsafe pids
	await handler("kill 0", ctx);
	await handler("kill 1abc", ctx);
	await handler(`kill ${process.pid}`, ctx);
	// then all are usage errors and this process survives
	assert.deepEqual(
		notifications.map((n) => n.level),
		["error", "error", "error"],
	);
	assert.ok(process.pid > 0);
});

test("should reject traversal and bad-extension spritesheetPath in validatePetJson", async () => {
	const { validatePetJson } = await import("../extensions/petdex.ts");
	const base = { id: "boba", displayName: "Boba", description: "x" };
	// when spritesheetPath escapes or has the wrong extension
	// then validation throws
	assert.throws(() => validatePetJson({ ...base, spritesheetPath: "sub/../sprite.webp" }));
	assert.throws(() => validatePetJson({ ...base, spritesheetPath: "/abs/sprite.webp" }));
	assert.throws(() => validatePetJson({ ...base, spritesheetPath: "sprite.jpg" }));
	assert.equal(validatePetJson({ ...base, spritesheetPath: "sub/sprite.png" }).spritesheetPath, "sub/sprite.png");
});

test("should reject a traversal manifest slug in installPetdexPet", async () => {
	const { installPetdexPet } = await import("../extensions/petdex.ts");
	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async () =>
		new Response(
			JSON.stringify({
				pets: [
					{
						slug: "ok-pet",
						displayName: "Ok",
						spritesheetUrl: "https://x.test/s.png",
						petJsonUrl: "https://x.test/p.json",
					},
				],
			}),
			{ status: 200 },
		)) as typeof fetch;
	try {
		// when installing an invalid slug
		// then it throws before any network install
		await assert.rejects(() => installPetdexPet("../evil"));
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("should resolve path.txt only inside dist", async () => {
	const { resolveElectronBinary } = await import("../extensions/electron-installer.ts");
	// given a package whose path.txt escapes dist
	const pkg = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-electron-"));
	const dist = join(pkg, "node_modules", "electron", "dist");
	mkdirSync(dist, { recursive: true });
	mkdirSync(join(pkg, "node_modules", "electron"), { recursive: true });
	writeFileSync(join(pkg, "node_modules", "electron", "path.txt"), "../../../bin/evil");
	// when resolving the binary
	// then traversal yields null, but a contained name resolves
	assert.equal(resolveElectronBinary(pkg), null);
	writeFileSync(join(pkg, "node_modules", "electron", "path.txt"), "electron");
	writeFileSync(join(dist, "electron"), "");
	assert.equal(resolveElectronBinary(pkg), join(dist, "electron"));
	rmSync(pkg, { recursive: true, force: true });
});

test("should write the PID file with 0600 and replace a symlink", async () => {
	const { PID_FILE, writePidFile } = await import("../extensions/electron-manager.ts");
	// given a symlink pointing at a victim file
	mkdirSync(dirname(PID_FILE), { recursive: true });
	const victim = join(dirname(PID_FILE), "victim");
	writeFileSync(victim, "keep");
	symlinkSync(victim, PID_FILE);
	// when writing the pid file
	writePidFile(4242);
	// then the victim is untouched and the file is 0600
	assert.equal(readFileSync(victim, "utf8"), "keep");
	assert.equal(readFileSync(PID_FILE, "utf8"), "4242");
	assert.equal(statSync(PID_FILE).mode & 0o777, 0o600);
	rmSync(PID_FILE, { force: true });
	rmSync(victim, { force: true });
});

test("should not kill a non-companion pid via killVerifiedCompanion", async () => {
	const { isPokepetCompanion, killVerifiedCompanion } = await import("../extensions/electron-manager.ts");
	// given this test process, which is not an Electron companion
	// when re-verifying and killing it
	assert.equal(isPokepetCompanion(process.pid), false);
	assert.equal(killVerifiedCompanion(process.pid), false);
	// then this process is still alive
	assert.ok(process.pid > 0);
});

test("should reject native-cache filenames escaping the cache dir", async () => {
	const { readCachedNativePet } = await import("../extensions/petdex-native-renderer.ts");
	// given a frames.json whose filename escapes the cache dir
	const root = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-cache-"));
	writeFileSync(join(dirname(root), "secret.png"), Buffer.from("x"));
	writeFileSync(
		join(root, "frames.json"),
		JSON.stringify({
			slug: "p",
			displayName: "P",
			frameWidth: 1,
			frameHeight: 1,
			cacheKey: "h",
			frames: { idle: [{ filename: "../secret.png", width: 1, height: 1 }] },
		}),
	);
	// when reading the cached pet
	// then it is rejected
	assert.equal(readCachedNativePet(join(root, "frames.json")), undefined);
	rmSync(root, { recursive: true, force: true });
});

test("should reject shell metacharacters in cli.js add slug", () => {
	const marker = join(tmpdir(), `pwned-${process.pid}`);
	// when running cli.js with a shell-injection slug
	const result = spawnSync(process.execPath, [join(repoRoot, "scripts", "cli.js"), "add", `x; touch ${marker}`], {
		encoding: "utf8",
	});
	// then it exits non-zero without creating the marker
	assert.equal(result.status, 1);
	assert.ok(!existsSync(marker));
});
