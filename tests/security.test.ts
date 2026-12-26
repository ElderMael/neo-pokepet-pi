import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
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

test("should reject root itself and symlink escapes in resolveContainedPath", async () => {
	const { resolveContainedPath } = await import("../extensions/petdex.ts");
	// given a root with a symlinked dir and file pointing outside it
	const root = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-root-"));
	const outside = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-outside-"));
	mkdirSync(join(root, "sub"), { recursive: true });
	writeFileSync(join(outside, "file.png"), "outside");
	symlinkSync(outside, join(root, "link"));
	symlinkSync(join(outside, "file.png"), join(root, "file-link.png"));
	try {
		// when resolving root itself, a `..` escape, or a symlink escape
		// then all are rejected, but a real nested path resolves inside root
		assert.equal(resolveContainedPath(root, "."), null);
		assert.equal(resolveContainedPath(root, "sub/.."), null);
		assert.equal(resolveContainedPath(root, "link/file.png"), null);
		assert.equal(resolveContainedPath(root, "file-link.png"), null);
		assert.equal(resolveContainedPath(root, ""), null);
		assert.equal(resolveContainedPath(root, "/abs/file.png"), null);
		assert.equal(resolveContainedPath(root, "sub/file.png"), join(realpathSync(root), "sub", "file.png"));
	} finally {
		rmSync(root, { recursive: true, force: true });
		rmSync(outside, { recursive: true, force: true });
	}
});

test("should bound isValidKillPid to safe integers <= 2147483647", async () => {
	const { isValidKillPid } = await import("../extensions/index.ts");
	// given the maximum 32-bit PID and values above it
	// when validating kill arguments
	// then only the in-range value passes
	assert.equal(isValidKillPid("2147483647", 100, 101), 2147483647);
	assert.equal(isValidKillPid("2147483648", 100, 101), null);
	assert.equal(isValidKillPid("9007199254740993", 100, 101), null);
});

test("should bound readPidFile to >= 2 and <= 2147483647", async () => {
	const { PID_FILE, readPidFile } = await import("../extensions/electron-manager.ts");
	mkdirSync(dirname(PID_FILE), { recursive: true });
	try {
		// given pidfile contents at and beyond the range
		// when reading the pidfile
		// then out-of-range values are rejected
		writeFileSync(PID_FILE, "1");
		assert.equal(readPidFile(), null);
		writeFileSync(PID_FILE, "2");
		assert.equal(readPidFile(), 2);
		writeFileSync(PID_FILE, "2147483647");
		assert.equal(readPidFile(), 2147483647);
		writeFileSync(PID_FILE, "2147483648");
		assert.equal(readPidFile(), null);
		writeFileSync(PID_FILE, "9007199254740993");
		assert.equal(readPidFile(), null);
	} finally {
		rmSync(PID_FILE, { force: true });
	}
});

test("should replace an existing regular PID file with 0600 in writePidFile", async () => {
	const { PID_FILE, writePidFile } = await import("../extensions/electron-manager.ts");
	mkdirSync(dirname(PID_FILE), { recursive: true });
	writeFileSync(PID_FILE, "old");
	// when writing over an existing regular file (EEXIST retry)
	writePidFile(4242);
	// then the new pid replaces it with 0600
	assert.equal(readFileSync(PID_FILE, "utf8"), "4242");
	assert.equal(statSync(PID_FILE).mode & 0o777, 0o600);
	rmSync(PID_FILE, { force: true });
});

test("should require argv[1] to be exactly main.cjs", async () => {
	const { isMainScriptArgv } = await import("../extensions/electron-manager.ts");
	const mainScript = join(repoRoot, "extensions", "electron", "main.cjs");
	// given argv variants, including a Chromium switch and substring lookalikes
	// when checking the script token
	// then only an exact first script token passes
	assert.equal(isMainScriptArgv(["electron", mainScript, "--port=1"]), true);
	assert.equal(isMainScriptArgv(["electron", "--ozone-platform=x11", mainScript, "--port=1"]), true);
	assert.equal(isMainScriptArgv(["electron", `${mainScript}.evil`]), false);
	assert.equal(isMainScriptArgv(["electron", "--x", mainScript]), true);
	assert.equal(isMainScriptArgv(["electron", "other", mainScript]), false);
	assert.equal(isMainScriptArgv(["electron", "--arg", mainScript]), true);
});

test("should drop traversal manifest-entry slugs in fetchPetdexManifest", async () => {
	const { fetchPetdexManifest } = await import("../extensions/petdex.ts");
	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async () =>
		new Response(
			JSON.stringify({
				pets: [
					{
						slug: "../evil",
						displayName: "Evil",
						spritesheetUrl: "https://x.test/s.png",
						petJsonUrl: "https://x.test/p.json",
					},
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
		// when fetching the manifest
		// then only the valid slug entry survives
		assert.deepEqual(
			(await fetchPetdexManifest()).pets.map((pet) => pet.slug),
			["ok-pet"],
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("should not write native-cache frames through .. or a symlink", async () => {
	const { writeCachedNativePet } = await import("../extensions/petdex-native-renderer.ts");
	const root = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-native-write-"));
	const outside = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-native-outside-"));
	const victim = join(outside, "victim.png");
	writeFileSync(victim, "keep");
	symlinkSync(victim, join(root, "idle-0.png"));
	const empty: Record<string, never[]> = {};
	for (const state of ["idle", "runRight", "runLeft", "wave", "jump", "failed", "waiting", "running", "review"]) {
		empty[state] = [];
	}
	const rendered = {
		slug: "p",
		displayName: "P",
		frameWidth: 1,
		frameHeight: 1,
		cacheKey: "h",
		frames: {
			...empty,
			idle: [
				{ filename: "../victim.png", base64: Buffer.from("x").toString("base64"), width: 1, height: 1 },
				{ filename: "idle-0.png", base64: Buffer.from("x").toString("base64"), width: 1, height: 1 },
			],
		},
	};
	try {
		// when writing the cache manifest
		writeCachedNativePet(join(root, "frames.json"), rendered as never);
		// then the victim is untouched and no escaping frame is recorded
		assert.equal(readFileSync(victim, "utf8"), "keep");
		assert.deepEqual(JSON.parse(readFileSync(join(root, "frames.json"), "utf8")).frames.idle, []);
	} finally {
		rmSync(root, { recursive: true, force: true });
		rmSync(outside, { recursive: true, force: true });
	}
});

test("should install a CLI pet with a nested spritesheetPath", async () => {
	const cliPetsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-cli-"));
	let port = 0;
	const server = createServer((req, res) => {
		const base = `http://127.0.0.1:${port}`;
		if (req.url === "/api/manifest") {
			res.end(
				JSON.stringify({
					pets: [
						{
							slug: "../evil",
							displayName: "Evil",
							spritesheetUrl: `${base}/sprite.png`,
							petJsonUrl: `${base}/pet.json`,
						},
						{
							slug: "nested-pet",
							displayName: "Nested",
							spritesheetUrl: `${base}/sprite.png`,
							petJsonUrl: `${base}/pet.json`,
						},
					],
				}),
			);
		} else if (req.url === "/pet.json") {
			res.end(
				JSON.stringify({
					id: "nested-pet",
					displayName: "Nested",
					description: "x",
					spritesheetPath: "sub/sprite.png",
				}),
			);
		} else if (req.url === "/sprite.png") {
			res.end(Buffer.from("sprite"));
		} else {
			res.writeHead(404);
			res.end();
		}
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	port = (server.address() as { port: number }).port;
	try {
		// when installing via cli.js against the local manifest (async: the
		// server lives in this process, so a sync spawn would starve it)
		const result = await new Promise<{ status: number; stderr: string }>((resolveRun, rejectRun) => {
			const childEnv = { ...process.env };
			childEnv["PI_POKEPET_PETDEX_DIR"] = cliPetsDir;
			childEnv["PI_POKEPET_PETDEX_MANIFEST_URL"] = `http://127.0.0.1:${port}/api/manifest`;
			const child = spawn(process.execPath, [join(repoRoot, "scripts", "cli.js"), "add", "nested-pet"], {
				env: childEnv,
			});
			let stderr = "";
			child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
			child.on("error", rejectRun);
			child.on("close", (status) => resolveRun({ status: status ?? 1, stderr }));
		});
		// then the nested sprite is created and no traversal dir appears
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(cliPetsDir, "nested-pet", "sub", "sprite.png"), "utf8"), "sprite");
		assert.ok(existsSync(join(cliPetsDir, "nested-pet", "pet.json")));
		assert.ok(!existsSync(join(dirname(cliPetsDir), "evil")));
	} finally {
		server.close();
		rmSync(cliPetsDir, { recursive: true, force: true });
	}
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
