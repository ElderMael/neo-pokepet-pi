import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { isolateHome } from "./helpers/home.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const homeDir = isolateHome("neo-pokepet-pi-electron-home-");
process.env.PI_POKEPET_PETDEX_DIR = join(homeDir, "pets");

async function startManager() {
	const mod = await import("../extensions/electron-manager.ts");
	const { state } = await import("../extensions/state.ts");
	mod.startElectronManager();
	const deadline = Date.now() + 5000;
	while (mod.getManagerStatus().serverPort === 0 && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.notEqual(mod.getManagerStatus().serverPort, 0);
	return { mod, state, port: mod.getManagerStatus().serverPort };
}

test("should require a token and POST-only /action/feed from an allowed origin", async () => {
	const { mod, state, port } = await startManager();
	const base = `http://127.0.0.1:${port}`;
	const token = mod.getLaunchToken();
	// given energy at 50
	state.energy = 50;
	try {
		// when feeding with GET, no token, or a hostile origin
		// then nothing mutates and each is rejected
		const get = await fetch(`${base}/action/feed?token=${token}`);
		await get.text();
		assert.equal(get.status, 405);
		const noTokenHeaders = new Headers();
		noTokenHeaders.set("Origin", "file://");
		const noToken = await fetch(`${base}/action/feed`, {
			method: "POST",
			headers: noTokenHeaders,
		});
		await noToken.text();
		assert.equal(noToken.status, 401);
		const hostileHeaders = new Headers();
		hostileHeaders.set("Origin", "https://evil.example");
		hostileHeaders.set("X-Pet-Token", token);
		const hostile = await fetch(`${base}/action/feed`, {
			method: "POST",
			headers: hostileHeaders,
		});
		await hostile.text();
		assert.equal(hostile.status, 403);
		assert.equal(state.energy, 50);
		// when feeding with token and the file:// origin
		const okHeaders = new Headers();
		okHeaders.set("Origin", "file://");
		okHeaders.set("X-Pet-Token", token);
		const ok = await fetch(`${base}/action/feed`, {
			method: "POST",
			headers: okHeaders,
		});
		// then it mutates once
		await ok.text();
		assert.equal(ok.status, 200);
		assert.equal(state.energy, 80);
	} finally {
		mod.stopElectronManager();
	}
});

test("should require a token for /events and /spritesheet and delete /state", async () => {
	const { mod, port } = await startManager();
	const base = `http://127.0.0.1:${port}`;
	try {
		const statusOf = async (url: string) => {
			const res = await fetch(url);
			await res.text();
			return res.status;
		};
		// when requesting without a token
		// then both are 401, and /state is gone
		assert.equal(await statusOf(`${base}/events`), 401);
		assert.equal(await statusOf(`${base}/spritesheet`), 401);
		assert.equal(await statusOf(`${base}/state?token=${mod.getLaunchToken()}`), 404);
		// when requesting /events with a token
		// then it streams (destroyed after the first SSE frame)
		const streamed = await new Promise<{ status: number; type: string }>((resolve, reject) => {
			httpGet(
				`${base}/events?token=${mod.getLaunchToken()}`,
				{ headers: { ["Origin" as string]: "file://" } },
				(res) => {
					res.once("data", () => {
						res.destroy();
						resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "" });
					});
					res.once("error", () => {});
				},
			).once("error", reject);
		});
		assert.equal(streamed.status, 200);
		assert.equal(streamed.type, "text/event-stream");
	} finally {
		mod.stopElectronManager();
	}
});

test("should not throw on multibyte token candidates and rotate the token on restart", async () => {
	const { isValidToken } = await import("../extensions/electron-manager.ts");
	// given a 64-char expected token
	const expected = "a".repeat(64);
	// when the candidate has the same char length but more bytes
	// then it is simply invalid, not a timingSafeEqual RangeError
	assert.equal(isValidToken(`\u00e9${"a".repeat(63)}`, expected), false);
	assert.equal(isValidToken(expected, expected), true);
	// given a running manager
	const first = await startManager();
	const firstToken = first.mod.getLaunchToken();
	first.mod.stopElectronManager();
	// when restarting the manager
	const second = await startManager();
	try {
		// then a fresh per-launch token is issued
		assert.notEqual(second.mod.getLaunchToken(), firstToken);
	} finally {
		second.mod.stopElectronManager();
	}
});

test("should require an allowed origin for /events and /spritesheet and a header token for /action/feed", async () => {
	const { mod, state, port } = await startManager();
	const base = `http://127.0.0.1:${port}`;
	const token = mod.getLaunchToken();
	state.energy = 50;
	try {
		// given a valid token but a hostile Origin
		// when requesting /events and /spritesheet
		// then both are 403, not 200/401
		const hostile = new Headers();
		hostile.set("Origin", "https://evil.example");
		// /events is a stream: abort after the headers arrive, read status first.
		let eventsStatus = 0;
		try {
			const events = await fetch(`${base}/events?token=${token}`, {
				headers: hostile,
				signal: AbortSignal.timeout(1000),
			});
			eventsStatus = events.status;
			await events.text();
		} catch {
			/* aborted stream: status was already captured */
		}
		assert.equal(eventsStatus, 403);
		const sheet = await fetch(`${base}/spritesheet?token=${token}`, { headers: hostile });
		await sheet.text();
		assert.equal(sheet.status, 403);
		// when feeding with the token only in the query string
		// then it is 401 and energy does not mutate
		const queryHeaders = new Headers();
		queryHeaders.set("Origin", "file://");
		const queryOnly = await fetch(`${base}/action/feed?token=${token}`, {
			method: "POST",
			headers: queryHeaders,
		});
		await queryOnly.text();
		assert.equal(queryOnly.status, 401);
		assert.equal(state.energy, 50);
		// when feeding with the header token and the file:// origin
		// then it still succeeds
		const okHeaders = new Headers();
		okHeaders.set("Origin", "file://");
		okHeaders.set("X-Pet-Token", token);
		const ok = await fetch(`${base}/action/feed`, {
			method: "POST",
			headers: okHeaders,
		});
		await ok.text();
		assert.equal(ok.status, 200);
		assert.equal(state.energy, 80);
	} finally {
		mod.stopElectronManager();
	}
});

test("should parse only strict digit ports and allow only local origins", async () => {
	const { parseStrictPort, isAllowedOrigin, isValidToken } = await import("../extensions/electron-manager.ts");
	// when parsing port values
	// then trailing junk and out-of-range values are 0
	assert.equal(parseStrictPort("123abc"), 0);
	assert.equal(parseStrictPort("123"), 123);
	assert.equal(parseStrictPort("0"), 0);
	assert.equal(parseStrictPort("65536"), 0);
	assert.equal(parseStrictPort(undefined), 0);
	// when checking origins and tokens
	// then only file:// or this loopback port, and exact tokens, pass
	assert.equal(isAllowedOrigin("file://", 4242), true);
	assert.equal(isAllowedOrigin("http://127.0.0.1:4242", 4242), true);
	assert.equal(isAllowedOrigin("https://evil.example", 4242), false);
	assert.equal(isAllowedOrigin(undefined, 4242), false);
	assert.equal(isValidToken("abc", "abc"), true);
	assert.equal(isValidToken("ab", "abc"), false);
});

test("should chown chrome-sandbox to root before chmod so the setuid bit survives", () => {
	// given the ensureChromeSandboxSetuid source
	const src = readFileSync(join(repoRoot, "extensions/electron-manager.ts"), "utf8");
	// when locating the chown and chmod calls
	const chownAt = src.indexOf('execFileSync("chown"');
	const chmodAt = src.indexOf('execFileSync("chmod"');
	// then chown runs first: on Linux chown clears the setuid bit, so
	// chmod 4755 before chown would leave a non-setuid root helper
	assert.ok(chownAt > 0 && chmodAt > 0);
	assert.ok(chownAt < chmodAt);
	// and a symlinked helper is rejected before any chmod/chown follows it
	assert.match(src, /isSymbolicLink\(\)/);
});

test("should reject a symlinked chrome-sandbox helper as not setuid", async () => {
	const { ensureChromeSandboxSetuid } = await import("../extensions/electron-manager.ts");
	// given a chrome-sandbox symlink beside a binary path
	const dir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-sandbox-"));
	test.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(join(dir, "target"), "x");
	symlinkSync(join(dir, "target"), join(dir, "chrome-sandbox"));
	// when checking the helper
	// then it is not setuid-root, even if chmod/chown would set it on the target
	assert.equal(ensureChromeSandboxSetuid(join(dir, "electron")), false);
	assert.equal(lstatSync(join(dir, "target")).mode & 0o4000, 0);
});

test("should report a missing chrome-sandbox helper as not setuid", async () => {
	const { ensureChromeSandboxSetuid } = await import("../extensions/electron-manager.ts");
	// given no binary beside the helper
	// when checking the helper
	// then it is not setuid-root
	assert.equal(ensureChromeSandboxSetuid(join(tmpdir(), "no-such-electron")), false);
});

test("should pin electron >= 42.11.16 and sharp >= 0.35.5 in the lockfile", () => {
	const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
	const lock = JSON.parse(readFileSync(join(repoRoot, "package-lock.json"), "utf8"));
	// when reading the declared ranges and resolved versions
	// then both meet the advisory floors
	assert.equal(pkg.dependencies.electron, "^42.11.16");
	assert.equal(pkg.dependencies.sharp, "^0.35.5");
	const gte = (v: string, floor: string) =>
		v
			.split(".")
			.map(Number)
			.reduce((a: number, n: number) => a * 1000 + n, 0) >=
		floor
			.split(".")
			.map(Number)
			.reduce((a: number, n: number) => a * 1000 + n, 0);
	assert.ok(gte(lock.packages["node_modules/electron"].version, "42.11.16"));
	assert.ok(gte(lock.packages["node_modules/sharp"].version, "0.35.5"));
});

test("should validate every serialized SSE field and navigate only to index.html", () => {
	const renderer = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	const main = readFileSync(join(repoRoot, "extensions/electron/main.cjs"), "utf8");
	const html = readFileSync(join(repoRoot, "extensions/electron/index.html"), "utf8");
	// given the validateSseState function
	const validate = renderer.slice(
		renderer.indexOf("function validateSseState"),
		renderer.indexOf("const petContainer"),
	);
	// when inspecting it
	// then every field getSerializedState emits is type-checked
	for (const field of ["description", "lastIntent"]) {
		assert.match(validate, new RegExp(`data\\.${field}`), field);
	}
	// and navigation is pinned to this index.html, in top and subframes
	assert.match(main, /will-frame-navigate/);
	assert.match(main, /pathToFileURL/);
	assert.doesNotMatch(main, /url\.startsWith\("file:\/\/"\)/);
	// and the CSP forbids plugins and base hijack
	assert.match(html, /object-src 'none'/);
	assert.match(html, /base-uri 'none'/);
});

test("should serve /spritesheet streamed with validators and 304 on If-None-Match", async () => {
	// given a local pet with a spritesheet
	const { mod, state, port } = await startManager();
	const base = `http://127.0.0.1:${port}`;
	const token = mod.getLaunchToken();
	const dir = join(homeDir, "pets", "sheet-pet");
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "pet.json"),
		JSON.stringify({ id: "sheet-pet", displayName: "Sheet", description: "x", spritesheetPath: "spritesheet.png" }),
	);
	writeFileSync(join(dir, "spritesheet.png"), Buffer.from("sprite-bytes"));
	state.imagePetSlug = "sheet-pet";
	try {
		// when fetching with an allowed origin
		const firstHeaders = new Headers();
		firstHeaders.set("Origin", "file://");
		const first = await fetch(`${base}/spritesheet?token=${token}`, { headers: firstHeaders });
		// then it streams with an ETag, Last-Modified and immutable caching
		assert.equal(first.status, 200);
		assert.equal(await first.text(), "sprite-bytes");
		assert.match(first.headers.get("etag") ?? "", /^"\d+-\d+"$/);
		assert.ok(first.headers.get("last-modified"));
		assert.match(first.headers.get("cache-control") ?? "", /immutable/);
		// when revalidating with the ETag
		const revalidateHeaders = new Headers();
		revalidateHeaders.set("Origin", "file://");
		revalidateHeaders.set("If-None-Match", first.headers.get("etag")!);
		const revalidated = await fetch(`${base}/spritesheet?token=${token}`, { headers: revalidateHeaders });
		// then it is 304 with no body
		assert.equal(revalidated.status, 304);
		assert.equal(await revalidated.text(), "");
	} finally {
		state.imagePetSlug = "";
		mod.stopElectronManager();
	}
});

test("should sandbox, guard navigation and validate SSE in the Electron shell", () => {
	const main = readFileSync(join(repoRoot, "extensions/electron/main.cjs"), "utf8");
	const html = readFileSync(join(repoRoot, "extensions/electron/index.html"), "utf8");
	const renderer = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	// when inspecting the shell sources
	// then the trust-boundary fixes are present
	assert.match(main, /sandbox: true/);
	assert.match(main, /setWindowOpenHandler/);
	assert.match(main, /will-navigate/);
	assert.doesNotMatch(main, /appendSwitch\("no-sandbox"\)/);
	assert.match(html, /default-src 'self'/);
	assert.match(html, /id="close-window"/);
	assert.match(renderer, /validateSseState\(JSON\.parse\(event\.data\)\)/);
	assert.match(renderer, /method: "POST"/);
	assert.match(renderer, /\/action\/feed/);
	assert.match(renderer, /close-window/);
});

test("should render an energy bar with a golden surge segment past 100", () => {
	const html = readFileSync(join(repoRoot, "extensions/electron/index.html"), "utf8");
	const renderer = readFileSync(join(repoRoot, "extensions/electron/renderer.js"), "utf8");
	assert.match(html, /id="energy-bar"/);
	assert.match(html, /id="energy-surge"/);
	assert.match(renderer, /function updateEnergyBar/);
	assert.match(renderer, /energy - 100/);
	assert.match(renderer, /updateEnergyBar\(state\.energy\)/);
});
