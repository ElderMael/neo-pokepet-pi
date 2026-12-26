#!/usr/bin/env node

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const FETCH_TIMEOUT_MS = 30_000;
function assertHttpUrl(url) {
	const p = new URL(url);
	if (p.protocol !== "http:" && p.protocol !== "https:") throw new Error(`download URL must be http(s): ${url}`);
}
async function readCapped(res, maxBytes) {
	const declared = Number(res.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`download exceeds ${maxBytes} bytes`);
	if (!res.body) return Buffer.from(await res.arrayBuffer());
	const reader = res.body.getReader();
	const chunks = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			throw new Error(`download exceeds ${maxBytes} bytes`);
		}
		chunks.push(Buffer.from(value));
	}
	return Buffer.concat(chunks);
}
function writeNoSymlink(file, data) {
	try {
		if (fs.lstatSync(file).isSymbolicLink()) fs.rmSync(file, { force: true });
	} catch {}
	fs.writeFileSync(file, data);
}
const PETDEX_MANIFEST_URL = process.env.PI_POKEPET_PETDEX_MANIFEST_URL || "https://petdex.crafter.run/api/manifest";
const PETDEX_PETS_DIR = process.env.PI_POKEPET_PETDEX_DIR || path.join(os.homedir(), ".codex", "pets");

function isValidSlug(slug) {
	return typeof slug === "string" && /^[a-z0-9-]+$/.test(slug);
}

function isValidSpritesheetPath(filename) {
	if (typeof filename !== "string" || !filename || path.isAbsolute(filename)) return false;
	if (filename.split(/[\\/]+/).includes("..")) return false;
	const ext = path.extname(filename).toLowerCase();
	return ext === ".webp" || ext === ".png";
}

function realpathOrResolve(value) {
	let current = path.resolve(value);
	const suffix = [];
	for (;;) {
		try {
			fs.lstatSync(current);
			break;
		} catch {
			const parent = path.dirname(current);
			if (parent === current) break;
			suffix.unshift(path.basename(current));
			current = parent;
		}
	}
	try {
		const real = fs.realpathSync(current);
		return suffix.length ? path.join(real, ...suffix) : real;
	} catch {
		return path.resolve(value);
	}
}

// Strictly inside root (never root itself); symlinks in root or the
// candidate are resolved via realpath so a link pointing outside is rejected.
function resolveContained(root, relativePath) {
	const realRoot = realpathOrResolve(root);
	const candidate = realpathOrResolve(path.resolve(realRoot, relativePath));
	if (candidate === realRoot) return null;
	const prefix = realRoot === path.sep ? path.sep : `${realRoot}${path.sep}`;
	return candidate.startsWith(prefix) ? candidate : null;
}

const USAGE = `Usage:
  npx neo-pokepet-pi add <slug>     Download and install a Petdex pet
  npx neo-pokepet-pi list          List installed pets
  npx neo-pokepet-pi remove <slug> Uninstall and delete a Petdex pet
  npx neo-pokepet-pi --help        Show this help
  npx neo-pokepet-pi --version     Show version`;

async function main() {
	const args = process.argv.slice(2);
	const command = args[0];
	const slug = args[1];

	if (command === "--help" || command === "-h" || command === undefined) {
		console.log(USAGE);
		process.exit(0);
	}
	if (command === "--version" || command === "-v") {
		console.log(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version);
		process.exit(0);
	}
	if (command === "list") {
		if (!fs.existsSync(PETDEX_PETS_DIR)) {
			console.log("No pets installed.");
			process.exit(0);
		}
		const slugs = fs
			.readdirSync(PETDEX_PETS_DIR, { withFileTypes: true })
			.filter((e) => e.isDirectory() && isValidSlug(e.name))
			.map((e) => e.name)
			.sort();
		console.log(slugs.length ? slugs.join("\n") : "No pets installed.");
		process.exit(0);
	}
	if (command === "remove") {
		if (!slug || !isValidSlug(slug)) {
			console.error(USAGE);
			process.exit(1);
		}
		const target = resolveContained(PETDEX_PETS_DIR, slug);
		if (!target || !fs.existsSync(target)) {
			console.error(`Pet "${slug}" is not installed.`);
			process.exit(1);
		}
		const rechecked = resolveContained(PETDEX_PETS_DIR, slug);
		if (!rechecked || rechecked !== target) {
			console.error(`Pet "${slug}" is not installed.`);
			process.exit(1);
		}
		fs.rmSync(target, { recursive: true, force: true });
		console.log(`Removed "${slug}".`);
		process.exit(0);
	}
	if (command !== "add" || !slug || !isValidSlug(slug)) {
		console.error(USAGE);
		process.exit(1);
	}

	console.log(`[neo-pokepet-pi] Looking for pet "${slug}"...`);

	try {
		// Fetch manifest
		let manifest = null;
		try {
			assertHttpUrl(PETDEX_MANIFEST_URL);
			const res = await fetch(PETDEX_MANIFEST_URL, {
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
			});
			if (res.ok) {
				manifest = JSON.parse((await readCapped(res, 1024 * 1024)).toString("utf8"));
			}
		} catch (_e) {
			// ignore fetch error to trigger fallback below
		}

		const entry = manifest ? manifest.pets.find((p) => p.slug === slug) : null;
		if (!entry) {
			console.log(
				`[neo-pokepet-pi] Pet "${slug}" not found in Petdex manifest (or server is offline). Falling back to community CLI via npx codex-pets...`,
			);
			execFileSync("npx", ["-y", "codex-pets", "add", slug], { stdio: "inherit" });
			console.log(`[neo-pokepet-pi] Successfully installed "${slug}" via community CLI.`);
			process.exit(0);
		}

		console.log(`[neo-pokepet-pi] Downloading "${slug}" from Petdex...`);
		if (!isValidSlug(entry.slug)) throw new Error(`Invalid manifest pet slug "${entry.slug}"`);
		const targetDir = resolveContained(PETDEX_PETS_DIR, entry.slug);
		if (!targetDir) throw new Error(`Invalid manifest pet slug "${entry.slug}"`);
		fs.mkdirSync(targetDir, { recursive: true });

		// Download pet.json and spritesheet (capped, http(s) only), validate
		// the spritesheet path BEFORE writing pet.json through any symlink.
		assertHttpUrl(entry.petJsonUrl);
		assertHttpUrl(entry.spritesheetUrl);
		const petJsonRes = await fetch(entry.petJsonUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!petJsonRes.ok) throw new Error(`Failed to download pet.json: ${petJsonRes.status}`);
		const petJson = (await readCapped(petJsonRes, 1024 * 1024)).toString("utf8");
		const spriteRes = await fetch(entry.spritesheetUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!spriteRes.ok) throw new Error(`Failed to download spritesheet: ${spriteRes.status}`);
		const spriteBuffer = await readCapped(spriteRes, 32 * 1024 * 1024);
		let filename = "spritesheet.webp";
		try {
			const meta = JSON.parse(petJson);
			if (meta.spritesheetPath) filename = meta.spritesheetPath;
		} catch (_e) {}
		if (!isValidSpritesheetPath(filename)) throw new Error(`Invalid spritesheetPath "${filename}"`);
		const spritePath = resolveContained(targetDir, filename);
		if (!spritePath) throw new Error(`Invalid spritesheetPath "${filename}"`);
		writeNoSymlink(path.join(targetDir, "pet.json"), petJson);
		fs.mkdirSync(path.dirname(spritePath), { recursive: true });
		writeNoSymlink(spritePath, spriteBuffer);
		console.log(`[neo-pokepet-pi] Successfully installed "${slug}" at ${targetDir}`);
	} catch (err) {
		console.error(`[neo-pokepet-pi] Error during installation: ${err.message}`);
		process.exit(1);
	}
}

main();
