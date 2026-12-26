import { type ChildProcess, execFileSync, execSync, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
	closeSync,
	createReadStream,
	existsSync,
	lstatSync,
	openSync,
	readdirSync,
	readFileSync,
	statSync,
	unlinkSync,
	writeSync,
} from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	ensureElectronBinary,
	hasDisplay,
	resetElectronInstallState,
	resolveElectronBinary,
} from "./electron-installer.ts";
import { feedPet } from "./pet-controller.ts";
import { loadLocalPetdexPet } from "./petdex.ts";
import { getPetPersonality, state } from "./state.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const workspaceDir = join(__dirname, "..");
const mainScript = join(workspaceDir, "extensions", "electron", "main.cjs");

// Cross-session lockfile recording the live companion's PID. Lets a new session
// reap an orphaned window left behind when pi exited uncleanly (terminal
// closed / SIGKILL / crash) before `session_shutdown` could kill it.
export const PID_FILE = join(homedir(), ".pi", "agent", "pokepet-electron.pid");

/** Parse a port strictly: digits only, 1–65535. `123abc` is 0, not 123. */
export function parseStrictPort(value: string | undefined): number {
	if (!value || !/^\d+$/.test(value)) return 0;
	const port = Number.parseInt(value, 10);
	return port >= 1 && port <= 65535 ? port : 0;
}

/** Per-launch token authorising the renderer against the loopback server. */
let launchToken = "";
export function getLaunchToken(): string {
	if (!launchToken) launchToken = randomBytes(32).toString("hex");
	return launchToken;
}

export function isValidToken(candidate: string | undefined, expected: string): boolean {
	if (!candidate || !expected) return false;
	// Compare byte lengths: timingSafeEqual throws when Buffers differ
	// in length, and a multibyte char has equal char length but more bytes.
	const candidateBytes = Buffer.from(candidate);
	const expectedBytes = Buffer.from(expected);
	if (candidateBytes.length !== expectedBytes.length) return false;
	return timingSafeEqual(candidateBytes, expectedBytes);
}

/** Only the local renderer (`file://`) or this server's loopback origin. */
export function isAllowedOrigin(origin: string | undefined, port: number): boolean {
	return origin === "file://" || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

/**
 * Fix the setuid `chrome-sandbox` helper beside `binaryPath` so the renderer
 * can run sandboxed. Returns true only when it is setuid-root; callers fall
 * back to `--no-sandbox` otherwise (e.g. a non-root user cannot chown root).
 */
export function ensureChromeSandboxSetuid(binaryPath: string): boolean {
	if (process.platform !== "linux") return true;
	const helper = join(dirname(binaryPath), "chrome-sandbox");
	if (!existsSync(helper)) return false;
	// A symlink would let chmod/chown setuid an attacker-chosen target.
	try {
		if (lstatSync(helper).isSymbolicLink()) return false;
	} catch {
		return false;
	}
	// chown BEFORE chmod: on Linux chown clears the setuid bit, so
	// chmod 4755 first would leave a non-setuid root-owned helper.
	try {
		execFileSync("chown", ["root:root", helper], { stdio: "ignore" });
	} catch {
		/* best-effort: non-root users cannot chown to root */
	}
	try {
		execFileSync("chmod", ["4755", helper], { stdio: "ignore" });
	} catch {
		/* best-effort */
	}
	try {
		const stat = statSync(helper);
		return (stat.mode & 0o4000) !== 0 && stat.uid === 0;
	} catch {
		return false;
	}
}

export function readPidFile(): number | null {
	try {
		if (!existsSync(PID_FILE)) return null;
		const raw = readFileSync(PID_FILE, "utf8").trim();
		if (!/^\d+$/.test(raw)) return null;
		const pid = Number.parseInt(raw, 10);
		return Number.isSafeInteger(pid) && pid >= 2 && pid <= 2147483647 ? pid : null;
	} catch {
		return null;
	}
}

/** Create the PID file with O_EXCL/0600 so a symlink cannot redirect the write.
 * Retries the unlink + `wx` pair on EEXIST, so a path recreated between the
 * unlink and the exclusive open does not fail the write. */
export function writePidFile(pid: number): void {
	try {
		let fd: number | undefined;
		for (let attempt = 0; attempt < 5 && fd === undefined; attempt++) {
			try {
				fd = openSync(PID_FILE, "wx", 0o600);
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
				if (attempt === 4) throw err;
				unlinkSync(PID_FILE);
			}
		}
		if (fd === undefined) throw new Error("could not create PID file");
		try {
			writeSync(fd, String(pid));
		} finally {
			closeSync(fd);
		}
	} catch {
		/* best-effort */
	}
}

function clearPidFile(): void {
	try {
		if (existsSync(PID_FILE)) unlinkSync(PID_FILE);
	} catch {
		/* best-effort */
	}
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** True when the first script token of `argv` is exactly `mainScript`.
 * Leading `--` Chromium switches (e.g. `--ozone-platform=x11`, stripped from
 * `process.argv` by Electron) are skipped; a path merely containing
 * `mainScript` as a substring or as a later argument does not count. */
export function isMainScriptArgv(argv: string[]): boolean {
	const script = argv.slice(1).find((token) => !token.startsWith("--"));
	return script === mainScript;
}

/**
 * Verify a PID is actually our Electron companion before killing it, so a PID
 * recycled by an unrelated process is never reaped. Requires `argv[1]` (the
 * first non-switch token) to be exactly our `main.cjs`.
 */
/** Read `pid`'s argv once: `/proc` on Linux, `ps` elsewhere. Null when gone. */
function readCompanionArgv(pid: number): string[] | null {
	try {
		if (process.platform === "linux") {
			return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
		}
		const out = execFileSync("ps", ["-p", String(pid), "-o", "command="], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		return out.trim().split(/\s+/);
	} catch {
		return null;
	}
}

export function isPokepetCompanion(pid: number): boolean {
	const argv = readCompanionArgv(pid);
	return argv !== null && isMainScriptArgv(argv);
}

/** True when `pid` is our companion bound to `serverPort` (not a `--type=` child). */
function isCompanionOnPort(pid: number): boolean {
	const argv = readCompanionArgv(pid);
	return (
		argv !== null &&
		isMainScriptArgv(argv) &&
		argv.includes(`--port=${serverPort}`) &&
		!argv.some((t) => t.startsWith("--type="))
	);
}

/** SIGTERM `pid` after a single verification it is our companion. Returns true if killed. */
export function killVerifiedCompanion(pid: number): boolean {
	if (!isPokepetCompanion(pid)) return false;
	try {
		process.kill(pid, "SIGTERM");
		return true;
	} catch {
		return false;
	}
}

/**
 * Kill a leftover companion window from a previously-crashed session so only one
 * exists. Called once at manager startup (not on every relaunch) so two
 * genuinely concurrent pi sessions don't fight over a single window.
 */
function reapStaleCompanion(): void {
	const pid = readPidFile();
	if (pid === null) return;
	if (electronProcess && electronProcess.pid === pid) return;
	if (!isProcessAlive(pid)) {
		clearPidFile();
		return;
	}
	// killVerifiedCompanion verifies once; leave a live non-companion —
	// and its pidfile — untouched, so a recycled PID is never reaped.
	if (killVerifiedCompanion(pid)) clearPidFile();
}

/**
 * Find live companion windows bound to the current server port. Lets us adopt an
 * already-running window instead of spawning a duplicate — covers re-entrant
 * renders and the Linux case where Electron relaunches itself (the spawned
 * handle exits while the real window keeps running, re-parented to pi).
 */
let lastCompanionScan = 0;
let lastCompanionPids: number[] = [];
export function findCompanionPids(force = false): number[] {
	if (!force && Date.now() - lastCompanionScan < 1000) return lastCompanionPids;
	if (serverPort === 0) {
		lastCompanionScan = Date.now();
		lastCompanionPids = [];
		return lastCompanionPids;
	}
	// PID-file fast path: seed the result, then still scan and merge so a
	// second companion on the port is not missed.
	const pid = readPidFile();
	const seeded = pid !== null && pid !== process.pid && isProcessAlive(pid) && isCompanionOnPort(pid) ? pid : null;
	const portArg = `--port=${serverPort}`;
	const pids: number[] = [];
	if (seeded !== null) pids.push(seeded);
	try {
		if (process.platform === "linux") {
			for (const entry of readdirSync("/proc")) {
				if (!/^\d+$/.test(entry)) continue;
				const pid = Number.parseInt(entry, 10);
				if (pid === process.pid) continue;
				try {
					const argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
					if (isMainScriptArgv(argv) && argv.includes(portArg) && !argv.some((t) => t.startsWith("--type=")))
						pids.push(pid);
				} catch {
					/* process vanished mid-scan */
				}
			}
		} else {
			const out = execSync("ps -ax -o pid=,command=", {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
				timeout: 2000,
				maxBuffer: 1024 * 1024,
			});
			for (const line of out.split("\n")) {
				const m = line.trim().match(/^(\d+)\s+(.*)$/);
				if (!m) continue;
				const pid = Number.parseInt(m[1]!, 10);
				if (pid === process.pid) continue;
				const argv = m[2]!.split(/\s+/);
				if (isMainScriptArgv(argv) && argv.includes(portArg) && !argv.some((t) => t.startsWith("--type=")))
					pids.push(pid);
			}
		}
	} catch {
		/* best-effort */
	}
	lastCompanionScan = Date.now();
	lastCompanionPids = [...new Set(pids)];
	return pids;
}

let server: Server | null = null;
let electronProcess: ChildProcess | null = null;
/** PID of the live window we believe is running (spawned or adopted). */
let companionPid: number | null = null;
let sseClients: ServerResponse[] = [];
let serverPort = 0;

/** Electron runtime lifecycle, used to drive the ASCII fallback in index.ts. */
export type ElectronStatus = "ready" | "installing" | "failed" | "unsupported" | "missing";
let installStatus: ElectronStatus = "missing";
let statusReason = "";

type NotifyFn = (msg: string, level: "info" | "error") => void;
let notifyFn: NotifyFn | null = null;
let onReadyFn: (() => void) | null = null;

/** index.ts registers UI hooks so the manager can notify the user and re-render. */
export function setElectronHooks(hooks: { notify?: NotifyFn; onReady?: () => void }): void {
	if (hooks.notify) notifyFn = hooks.notify;
	if (hooks.onReady) onReadyFn = hooks.onReady;
}

export function getElectronAvailability(): { status: ElectronStatus; reason: string } {
	return { status: installStatus, reason: statusReason };
}

/** True when terminal visuals should be used instead of the Electron window. */
export function shouldUseAsciiFallback(): boolean {
	return installStatus !== "ready";
}

export function isElectronRunning(): boolean {
	if (electronProcess !== null && electronProcess.exitCode === null && !electronProcess.killed) return true;
	if (companionPid !== null && isProcessAlive(companionPid)) return true;
	return false;
}

const personalityCache = new Map<string, ReturnType<typeof getPetPersonality>>();
function getSerializedState() {
	const pet = loadLocalPetdexPet(state.imagePetSlug);
	const petId = state.imagePetSlug || state.asciiPetKey;
	return {
		slug: state.imagePetSlug,
		displayName: pet?.metadata.displayName || state.imagePetSlug,
		description: pet?.metadata.description || "",
		nick: state.nick,
		mood: state.mood,
		message: state.message,
		energy: state.energy,
		lastIntent: state.lastIntent,
		personality: (() => {
			const key = `${petId}:${state.nick ?? ""}`;
			let v = personalityCache.get(key);
			if (!v) {
				v = getPetPersonality(petId, state.nick);
				personalityCache.set(key, v);
			}
			return v;
		})(),
	};
}

let lastBroadcastFingerprint = "";
export function broadcastState(): void {
	if (sseClients.length === 0) return;
	// Fingerprint only the fields that can change the payload before
	// serialising: frameIdx ticks every 180 ms, so serialising first
	// would never dedup. getSerializedState() omits frameIdx.
	const payload = getSerializedState();
	const fingerprint = JSON.stringify({
		slug: payload.slug,
		displayName: payload.displayName,
		description: payload.description,
		mood: payload.mood,
		message: payload.message,
		energy: Math.round(payload.energy),
		nick: payload.nick,
		lastIntent: payload.lastIntent,
		personality: payload.personality,
	});
	if (fingerprint === lastBroadcastFingerprint) return;
	lastBroadcastFingerprint = fingerprint;
	const data = JSON.stringify(getSerializedState());
	for (const client of sseClients) {
		try {
			client.write(`data: ${data}\n\n`);
		} catch {
			// ignore write errors on closed connections
		}
	}
}

let lastSpawnAt = 0;
let spritesheetPetMemo: { slug: string; fingerprint: string; pet: ReturnType<typeof loadLocalPetdexPet> } | undefined;
let fastExitCount = 0;
let intentionalStop = false;

function spawnElectron(binaryPath: string): void {
	intentionalStop = false;
	lastSpawnAt = Date.now();
	// On Linux, force the X11/XWayland backend at the process level. Native
	// Wayland has no protocol for a client to stay always-on-top or self-position,
	// so the floating pet widget cannot work there. Passing the switch as a real
	// CLI arg (Chromium parses it at startup) and stripping WAYLAND_DISPLAY from
	// the child env is far more reliable than app.commandLine.appendSwitch() inside
	// main.cjs, which runs after Ozone has already chosen a platform.
	// Only force X11 when an X server is actually reachable (DISPLAY set). On a
	// pure-Wayland session with no XWayland, forcing x11 + dropping WAYLAND_DISPLAY
	// would leave Electron with no platform at all, so we keep the native backend
	// there (the window still shows, just without reliable always-on-top).
	const forceX11 = process.platform === "linux" && Boolean(process.env.DISPLAY);
	const switches: string[] = forceX11 ? ["--ozone-platform=x11"] : [];
	// Sandboxed renderer needs a setuid-root chrome-sandbox; only fall back
	// to --no-sandbox when the helper cannot be fixed to setuid-root.
	if (process.platform === "linux" && !ensureChromeSandboxSetuid(binaryPath)) {
		switches.unshift("--no-sandbox");
	}
	const args = [...switches, mainScript, `--port=${serverPort}`];
	const env: NodeJS.ProcessEnv = { ...process.env };
	env.PI_POKEPET_LAUNCH_TOKEN = getLaunchToken();
	if (forceX11) {
		env.ELECTRON_OZONE_PLATFORM_HINT = "x11";
		delete env.WAYLAND_DISPLAY;
	}
	electronProcess = spawn(binaryPath, args, {
		detached: true,
		stdio: "ignore",
		env,
	});
	electronProcess.unref();
	companionPid = electronProcess.pid ?? null;
	if (electronProcess.pid) writePidFile(electronProcess.pid);
	electronProcess.on("error", (err) => {
		console.error("[neo-pokepet-pi] Failed to launch Electron process:", err.message);
		electronProcess = null;
	});
	electronProcess.on("exit", () => {
		const ranMs = Date.now() - lastSpawnAt;
		electronProcess = null;
		if (intentionalStop) {
			intentionalStop = false;
			companionPid = null;
			clearPidFile();
			return;
		}
		// On Linux, Electron may relaunch itself once at startup: the handle we
		// spawned exits while the real window keeps running (re-parented to pi).
		// Adopt that survivor instead of treating the companion as dead and
		// respawning a duplicate window.
		const survivors = findCompanionPids(true);
		if (survivors.length > 0) {
			companionPid = survivors[0]!;
			writePidFile(companionPid);
			return;
		}
		companionPid = null;
		clearPidFile();
		// A window that dies within a few seconds of launch usually means the host
		// can't run it (missing libs like libnss3/libgbm, no GPU, etc.). After two
		// fast crashes, stop relaunching on every render and fall back to ASCII.
		if (ranMs < 3000) {
			fastExitCount += 1;
			if (fastExitCount >= 2 && installStatus === "ready") {
				installStatus = "failed";
				statusReason = "window failed to start (missing system libs or no display?)";
				notifyFn?.("Electron window couldn't start; showing the ASCII pet instead. Details in /pet status.", "error");
				onReadyFn?.();
			}
		} else {
			fastExitCount = 0;
		}
	});
}

/**
 * Launch the Electron companion. Safe to call on every render: it is idempotent,
 * never spams logs, self-heals a missing runtime once per session, and silently
 * defers to the ASCII fallback when Electron cannot run (headless/offline).
 */
let launching = false;

export function launchElectron(): void {
	if (serverPort === 0) return;
	if (isElectronRunning()) return;
	// Re-entrancy guard: onReadyFn() below renders, which calls launchElectron()
	// again synchronously. Without this guard that re-entry spawned a 2nd window.
	if (launching) return;
	launching = true;
	try {
		launchElectronInner();
	} finally {
		launching = false;
	}
}

function launchElectronInner(): void {
	// Headless environments (SSH / WSL / no display) cannot show a window.
	if (!hasDisplay()) {
		if (installStatus !== "unsupported") {
			installStatus = "unsupported";
			statusReason = "no display detected (headless/SSH/WSL)";
			notifyFn?.("No display detected; showing the ASCII pet instead of the Electron window.", "info");
			onReadyFn?.();
		}
		return;
	}

	// A companion bound to this server is already up (an Electron relaunch
	// re-parented it, or a prior spawn whose handle we lost). Adopt it instead
	// of spawning a duplicate window.
	const existing = findCompanionPids();
	if (existing.length > 0) {
		companionPid = existing[0]!;
		writePidFile(companionPid);
		if (installStatus !== "ready") {
			installStatus = "ready";
			statusReason = "";
			onReadyFn?.();
		}
		return;
	}

	const binary = resolveElectronBinary(workspaceDir);
	if (binary) {
		// Spawn BEFORE notifying: onReadyFn() renders and re-enters launchElectron();
		// spawning first makes isElectronRunning() already true there, so no duplicate.
		spawnElectron(binary);
		if (installStatus !== "ready") {
			installStatus = "ready";
			statusReason = "";
			onReadyFn?.();
		}
		return;
	}

	// Binary missing. Self-heal exactly once; ASCII fallback covers the wait.
	if (installStatus === "installing" || installStatus === "failed") return;

	installStatus = "installing";
	statusReason = "downloading Electron runtime";
	notifyFn?.("Setting up the Electron companion (one-time download)\u2026 showing the ASCII pet meanwhile.", "info");
	onReadyFn?.();

	ensureElectronBinary({
		packageDir: workspaceDir,
		log: (msg) => console.log(`[neo-pokepet-pi] ${msg}`),
	})
		.then((ok) => {
			if (ok) {
				installStatus = "ready";
				statusReason = "";
				notifyFn?.("Electron companion is ready! \u2728", "info");
				onReadyFn?.();
				launchElectron();
			} else {
				installStatus = "failed";
				statusReason = "setup failed";
				notifyFn?.("Electron setup couldn't finish; staying in ASCII mode. Retry anytime with /pet setup.", "error");
				onReadyFn?.();
			}
		})
		.catch((err) => {
			installStatus = "failed";
			statusReason = err instanceof Error ? err.message : "setup failed";
			onReadyFn?.();
		});
}

/** Force a fresh Electron setup attempt (used by `/pet setup`). */
export function retryElectronSetup(): void {
	resetElectronInstallState();
	installStatus = "missing";
	statusReason = "";
	fastExitCount = 0;
	launchElectron();
}

export function startElectronManager(): void {
	if (server) return;

	// Reap any companion window orphaned by a previous unclean exit before we
	// spawn a fresh one, so a single terminal never shows two pets.
	reapStaleCompanion();

	server = createServer((req, res) => {
		const url = new URL(req.url ?? "", `http://localhost`);
		const origin = req.headers.origin;
		const headerToken = isValidToken(req.headers["x-pet-token"]?.toString(), getLaunchToken());
		// Query tokens only for EventSource/<img> (they cannot set headers);
		// /action/feed requires the header, so a leaked query token is useless.
		const queryToken = isValidToken(url.searchParams.get("token") ?? undefined, getLaunchToken());
		const hasToken = headerToken || queryToken;
		const deny = (status: number, body: string) => {
			res.writeHead(status, { "Content-Type": "text/plain" });
			res.end(body);
		};

		// Strict origin: only the local `file://` renderer or this loopback
		// port. Never `*` — any web page could otherwise read/mutate state.
		if (isAllowedOrigin(origin, serverPort)) {
			res.setHeader("Access-Control-Allow-Origin", origin!);
			res.setHeader("Vary", "Origin");
			res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
			res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Pet-Token");
		}

		if (req.method === "OPTIONS") {
			if (origin !== undefined && !isAllowedOrigin(origin, serverPort)) return deny(403, "Forbidden");
			res.writeHead(200);
			res.end();
			return;
		}

		if (url.pathname === "/events") {
			if (req.method !== "GET") return deny(405, "Method Not Allowed");
			if (!hasToken) return deny(401, "Unauthorized");
			if (!origin || !isAllowedOrigin(origin, serverPort)) return deny(403, "Forbidden");
			res.writeHead(200, {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache",
				connection: "keep-alive",
			});
			res.write("\n");
			sseClients.push(res);

			// Immediately sync with client
			res.write(`data: ${JSON.stringify(getSerializedState())}\n\n`);

			req.on("close", () => {
				sseClients = sseClients.filter((c) => c !== res);
			});
			return;
		}

		if (url.pathname === "/spritesheet") {
			if (req.method !== "GET") return deny(405, "Method Not Allowed");
			if (!hasToken) return deny(401, "Unauthorized");
			if (!origin || !isAllowedOrigin(origin, serverPort)) return deny(403, "Forbidden");
			let pet = spritesheetPetMemo?.slug === state.imagePetSlug ? spritesheetPetMemo.pet : undefined;
			let sheetStat: ReturnType<typeof statSync> | undefined;
			if (!pet) {
				pet = loadLocalPetdexPet(state.imagePetSlug);
				try {
					sheetStat = statSync(pet?.spritesheetPath ?? "");
				} catch {
					sheetStat = undefined;
				}
				if (pet && sheetStat)
					spritesheetPetMemo = {
						slug: state.imagePetSlug,
						fingerprint: `${sheetStat.size}-${Math.floor(sheetStat.mtimeMs)}`,
						pet,
					};
			} else {
				try {
					sheetStat = statSync(pet.spritesheetPath);
				} catch {
					sheetStat = undefined;
				}
				if (sheetStat && `${sheetStat.size}-${Math.floor(sheetStat.mtimeMs)}` !== spritesheetPetMemo!.fingerprint)
					pet = loadLocalPetdexPet(state.imagePetSlug);
			}
			if (pet && sheetStat?.isFile() && sheetStat.size <= 32 * 1024 * 1024) {
				const ext = pet.spritesheetPath.endsWith(".png") ? "png" : "webp";
				const etag = `"${sheetStat.size}-${Math.floor(sheetStat.mtimeMs)}"`;
				const lastModified = sheetStat.mtime.toUTCString();
				const cacheHeaders = {
					// biome-ignore lint/style/useNamingConvention: ETag is the HTTP header name
					ETag: etag,
					"Last-Modified": lastModified,
					"Cache-Control": "public, max-age=31536000, immutable",
				};
				const ifNoneMatch = req.headers["if-none-match"];
				const ifModifiedSince = req.headers["if-modified-since"];
				// If-None-Match takes precedence over If-Modified-Since.
				const notModified =
					ifNoneMatch !== undefined
						? ifNoneMatch.split(",").some((value) => {
								const candidate = value.trim().replace(/^W\//, "");
								return candidate === "*" || candidate === etag;
							})
						: ifModifiedSince !== undefined &&
							!Number.isNaN(Date.parse(ifModifiedSince)) &&
							sheetStat.mtimeMs <= Date.parse(ifModifiedSince);
				if (notModified) {
					res.writeHead(304, cacheHeaders);
					res.end();
				} else {
					res.writeHead(200, {
						...cacheHeaders,
						"Content-Type": `image/${ext}`,
						"Content-Length": sheetStat.size,
					});
					createReadStream(pet.spritesheetPath)
						.on("error", () => res.destroy())
						.pipe(res);
				}
			} else {
				res.writeHead(404);
				res.end("Not Found");
			}
			return;
		}

		if (url.pathname === "/action/feed") {
			if (req.method !== "POST") return deny(405, "Method Not Allowed");
			if (!headerToken) return deny(401, "Unauthorized");
			if (!origin || !isAllowedOrigin(origin, serverPort)) return deny(403, "Forbidden");
			feedPet();
			broadcastState();
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, energy: state.energy }));
			return;
		}

		res.writeHead(404);
		res.end("Not Found");
	});

	// Listen on dynamic port allocated by the OS
	server.listen(0, "127.0.0.1", () => {
		const addr = server?.address();
		if (addr && typeof addr === "object") {
			serverPort = addr.port;
			console.log(`[neo-pokepet-pi] HTTP/SSE Server running on port ${serverPort}`);
			if (state.style === "image") {
				launchElectron();
			}
		}
	});
}

export function stopElectron(): void {
	intentionalStop = true;
	if (electronProcess) {
		try {
			electronProcess.kill();
		} catch {
			// ignore kill failures
		}
		electronProcess = null;
	}
	// Kill the actual window process(es) too — the spawned handle may have exited
	// after an Electron relaunch while the real window kept running.
	const targets = new Set<number>(findCompanionPids(true));
	if (companionPid !== null) targets.add(companionPid);
	for (const pid of targets) {
		killVerifiedCompanion(pid);
	}
	companionPid = null;
	clearPidFile();
}

export function stopElectronManager(): void {
	stopElectron();
	if (server) {
		server.close();
		server = null;
	}
	serverPort = 0;
	launchToken = "";
	for (const client of sseClients) {
		client.end();
	}
	sseClients = [];
}

export function getManagerStatus(): { serverPort: number; electronPid: number | null } {
	return {
		serverPort,
		electronPid: electronProcess?.pid ?? companionPid ?? null,
	};
}
