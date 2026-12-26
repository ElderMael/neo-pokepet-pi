/**
 * Petdex package loading and gallery install helpers.
 *
 * Petdex pets live at ~/.codex/pets/<slug>/ as pet.json plus a spritesheet.
 * The public gallery manifest points at the same files over HTTPS.
 */

import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from "node:path";

export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_SPRITE_BYTES = 32 * 1024 * 1024;

export function assertHttpUrl(url: string): string {
	const parsed = new URL(url);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
		throw new Error(`download URL must be http(s): ${url}`);
	return url;
}

/** Read a Response body streaming, aborting once `maxBytes` is exceeded. */
export async function readCapped(res: Response, maxBytes: number): Promise<Buffer> {
	const declared = Number(res.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`download exceeds ${maxBytes} bytes`);
	if (!res.body) return Buffer.from(await res.arrayBuffer());
	const reader = res.body.getReader();
	const chunks: Buffer[] = [];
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

/** Write `path` without following a pre-planted symlink: unlink a symlink first. */
export function writeFileNoSymlink(path: string, data: string | Buffer): void {
	try {
		if (lstatSync(path).isSymbolicLink()) rmSync(path, { force: true });
	} catch {
		/* absent */
	}
	writeFileSync(path, data);
}
export const PETDEX_MANIFEST_URL = "https://petdex.crafter.run/api/manifest";
export const PETDEX_PETS_DIR = process.env.PI_POKEPET_PETDEX_DIR || join(homedir(), ".codex", "pets");

export interface PetdexMetadata {
	id: string;
	displayName: string;
	description: string;
	spritesheetPath: string;
}

export interface PetdexPet {
	slug: string;
	dir: string;
	metadata: PetdexMetadata;
	spritesheetPath: string;
}

export interface PetdexManifestPet {
	slug: string;
	displayName: string;
	kind?: string;
	submittedBy?: string;
	spritesheetUrl: string;
	petJsonUrl: string;
	zipUrl?: string | null;
}

export interface PetdexManifest {
	generatedAt?: string;
	total?: number;
	pets: PetdexManifestPet[];
}

const VALID_SPRITE_EXT = new Set([".webp", ".png"]);

export const SLUG_PATTERN = /^[a-z0-9-]+$/;

export function isValidSlug(slug: unknown): slug is string {
	return typeof slug === "string" && SLUG_PATTERN.test(slug);
}

/** Realpath of `pathValue`, resolving the deepest existing ancestor when the
 * tail does not exist yet, so a symlink in any existing component is followed. */
function realpathOrResolve(pathValue: string): string {
	let current = resolve(pathValue);
	const suffix: string[] = [];
	for (;;) {
		try {
			lstatSync(current);
			break;
		} catch {
			const parent = dirname(current);
			if (parent === current) break;
			suffix.unshift(basename(current));
			current = parent;
		}
	}
	try {
		const real = realpathSync(current);
		return suffix.length ? join(real, ...suffix) : real;
	} catch {
		return resolve(pathValue);
	}
}

/** Resolve `relativePath` strictly inside `root` (never `root` itself), or
 * null if absolute or escaping it. Symlinks in `root` or the candidate are
 * resolved via realpath, so a link pointing outside is rejected. */
export function resolveContainedPath(root: string, relativePath: string): string | null {
	if (!relativePath || isAbsolute(relativePath)) return null;
	const realRoot = realpathOrResolve(root);
	const candidate = realpathOrResolve(resolve(realRoot, relativePath));
	if (candidate === realRoot) return null;
	const prefix = realRoot === sep ? sep : `${realRoot}${sep}`;
	if (!candidate.startsWith(prefix)) return null;
	return candidate;
}

export function resolvePetdexPetDir(root: string, slug: string): string | null {
	return isValidSlug(slug) ? resolveContainedPath(root, slug) : null;
}

/** Normalized spritesheet path, or null if absolute, `..`-bearing, or wrong ext. */
export function validateSpritesheetPath(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || isAbsolute(trimmed)) return null;
	if (trimmed.split(/[\\/]+/).includes("..")) return null;
	const normalized = normalize(trimmed);
	if (!VALID_SPRITE_EXT.has(extname(normalized).toLowerCase())) return null;
	return normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

export function validatePetJson(raw: unknown): PetdexMetadata {
	if (!isRecord(raw)) throw new Error("pet.json must be an object");

	const id = cleanString(raw.id);
	const displayName = cleanString(raw.displayName);
	const description = cleanString(raw.description);
	const spritesheetPath = cleanString(raw.spritesheetPath);

	if (!id) throw new Error("pet.json missing id");
	if (!displayName) throw new Error("pet.json missing displayName");
	if (!description) throw new Error("pet.json missing description");
	if (!spritesheetPath) throw new Error("pet.json missing spritesheetPath");
	const normalized = validateSpritesheetPath(spritesheetPath);
	if (!normalized) throw new Error("spritesheetPath must be relative, `..`-free, and end in .webp or .png");

	return { id, displayName, description, spritesheetPath: normalized };
}

interface FileFingerprint {
	mtimeMs: number;
	size: number;
}

function fingerprintOf(path: string): FileFingerprint {
	const { mtimeMs, size } = statSync(path);
	return { mtimeMs, size };
}

function sameFingerprint(a: FileFingerprint, b: FileFingerprint): boolean {
	return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

function hashFile(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Hit re-hashes both files: a same-mtime/same-size rewrite misses on
// content, so stale metadata is never served.
const petCache = new Map<
	string,
	{
		pet: PetdexPet;
		petJson: FileFingerprint;
		spritesheet: FileFingerprint;
		petJsonHash: string;
		spritesheetHash: string;
	}
>();
export function invalidatePetCache(slug?: string): void {
	if (slug) petCache.delete(slug);
	else petCache.clear();
}
export function loadLocalPetdexPet(slug: string): PetdexPet | undefined {
	const safeSlug = slug.trim();
	// Fingerprint first: a hit needs no dir resolution at all.
	const hit = petCache.get(safeSlug);
	if (hit) {
		try {
			if (
				sameFingerprint(fingerprintOf(join(hit.pet.dir, "pet.json")), hit.petJson) &&
				sameFingerprint(fingerprintOf(hit.pet.spritesheetPath), hit.spritesheet) &&
				hashFile(join(hit.pet.dir, "pet.json")) === hit.petJsonHash &&
				hashFile(hit.pet.spritesheetPath) === hit.spritesheetHash
			)
				return hit.pet;
		} catch {
			/* fall through */
		}
	}
	const dir = resolvePetdexPetDir(PETDEX_PETS_DIR, safeSlug);
	if (!dir) return undefined;
	const petJsonPath = join(dir, "pet.json");
	if (!existsSync(petJsonPath)) return undefined;

	try {
		const metadata = validatePetJson(JSON.parse(readFileSync(petJsonPath, "utf8")));
		const spritesheetPath = resolveContainedPath(dir, metadata.spritesheetPath);
		if (!spritesheetPath) return undefined;
		if (!existsSync(spritesheetPath)) return undefined;
		const pet = { slug: safeSlug, dir, metadata, spritesheetPath };
		try {
			if (petCache.size >= 100) petCache.delete(petCache.keys().next().value!);
			petCache.set(safeSlug, {
				pet,
				petJson: fingerprintOf(petJsonPath),
				spritesheet: fingerprintOf(spritesheetPath),
				petJsonHash: hashFile(petJsonPath),
				spritesheetHash: hashFile(spritesheetPath),
			});
		} catch {
			/* ignore */
		}
		return pet;
	} catch {
		return undefined;
	}
}

export function listLocalPetdexPets(): PetdexPet[] {
	if (!existsSync(PETDEX_PETS_DIR)) return [];
	return readdirSync(PETDEX_PETS_DIR, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => loadLocalPetdexPet(entry.name))
		.filter((pet): pet is PetdexPet => Boolean(pet))
		.sort((a, b) => a.metadata.displayName.localeCompare(b.metadata.displayName));
}

const MANIFEST_CACHE_FILE = process.env.PI_POKEPET_PETDEX_DIR
	? join(process.env.PI_POKEPET_PETDEX_DIR, "pokepet-manifest.json")
	: join(homedir(), ".pi", "agent", "pokepet-manifest.json");

export const MANIFEST_CACHE_TTL_MS = 5 * 60_000;

/** Filter raw entries to usable ones before mapping, so invalid entries
 * never allocate a mapped pet. */
function normalizeManifest(rawData: unknown): PetdexManifest {
	if (!isRecord(rawData) || !Array.isArray(rawData.pets)) throw new Error("manifest response is invalid");
	return {
		generatedAt: cleanString(rawData.generatedAt) || undefined,
		total: typeof rawData.total === "number" ? rawData.total : rawData.pets.length,
		pets: rawData.pets
			.filter(
				(pet): pet is Record<string, unknown> =>
					isRecord(pet) &&
					isValidSlug(cleanString(pet.slug)) &&
					Boolean(cleanString(pet.displayName)) &&
					Boolean(cleanString(pet.spritesheetUrl)) &&
					Boolean(cleanString(pet.petJsonUrl)),
			)
			.map((pet) => ({
				slug: cleanString(pet.slug),
				displayName: cleanString(pet.displayName),
				kind: cleanString(pet.kind) || undefined,
				submittedBy: cleanString(pet.submittedBy) || undefined,
				spritesheetUrl: cleanString(pet.spritesheetUrl),
				petJsonUrl: cleanString(pet.petJsonUrl),
				zipUrl: cleanString(pet.zipUrl) || null,
			})),
	};
}

function isManifestCacheFresh(): boolean {
	try {
		return Date.now() - statSync(MANIFEST_CACHE_FILE).mtimeMs < MANIFEST_CACHE_TTL_MS;
	} catch {
		return false;
	}
}

let manifestMemo: { mtimeMs: number; size: number; data: PetdexManifest } | undefined;
let manifestMemory: { at: number; data: PetdexManifest } | undefined;

/** Memoise a fresh cache read by stat fingerprint: re-read/re-parse only
 * when mtime or size changes. */
function memoisedManifestCache(): PetdexManifest | undefined {
	try {
		const { mtimeMs, size } = statSync(MANIFEST_CACHE_FILE);
		if (manifestMemory && Date.now() - manifestMemory.at < MANIFEST_CACHE_TTL_MS) return manifestMemory.data;
		if (manifestMemo && manifestMemo.mtimeMs === mtimeMs && manifestMemo.size === size) return manifestMemo.data;
	} catch {
		/* fall through */
	}
	const cached = readManifestCache();
	if (cached) {
		try {
			const { mtimeMs, size } = statSync(MANIFEST_CACHE_FILE);
			manifestMemo = { mtimeMs, size, data: cached };
			manifestMemory = { at: Date.now(), data: cached };
		} catch {
			/* ignore */
		}
	}
	return cached;
}

function readManifestCache(): PetdexManifest | undefined {
	try {
		return normalizeManifest(JSON.parse(readFileSync(MANIFEST_CACHE_FILE, "utf8")) as unknown);
	} catch {
		return undefined;
	}
}

export async function fetchPetdexManifest(): Promise<PetdexManifest> {
	// Cache first: a fresh file avoids the network entirely.
	if (isManifestCacheFresh()) {
		const cached = memoisedManifestCache();
		if (cached) return cached;
	}
	let rawData: unknown;
	try {
		assertHttpUrl(PETDEX_MANIFEST_URL);
		const res = await fetch(PETDEX_MANIFEST_URL, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!res.ok) throw new Error(`manifest fetch failed (${res.status})`);
		rawData = JSON.parse((await readCapped(res, MAX_TEXT_BYTES)).toString("utf8")) as unknown;

		try {
			mkdirSync(dirname(MANIFEST_CACHE_FILE), { recursive: true });
			writeFileNoSymlink(MANIFEST_CACHE_FILE, JSON.stringify(rawData));
		} catch {
			// ignore cache write errors
		}
	} catch (err) {
		const cached = memoisedManifestCache();
		if (cached) return cached;
		throw err;
	}
	return normalizeManifest(rawData);
}

function extFromUrlOrType(url: string, contentType: string | null): ".webp" | ".png" {
	const ext = extname(new URL(url).pathname).toLowerCase();
	if (ext === ".png") return ".png";
	if (ext === ".webp") return ".webp";
	if (contentType?.includes("png")) return ".png";
	return ".webp";
}

async function downloadBytes(
	url: string,
	maxBytes = MAX_SPRITE_BYTES,
): Promise<{ bytes: Buffer; contentType: string | null }> {
	assertHttpUrl(url);
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`${basename(new URL(url).pathname) || "asset"} download failed (${res.status})`);
	return { bytes: await readCapped(res, maxBytes), contentType: res.headers.get("content-type") };
}

export async function installPetdexPet(slug: string): Promise<PetdexPet> {
	if (!isValidSlug(slug)) throw new Error(`Invalid pet slug "${slug}"`);
	const manifest = await fetchPetdexManifest();
	const entry = manifest.pets.find((pet) => pet.slug === slug);
	if (!entry) {
		console.log(
			`[neo-pokepet-pi] Pet "${slug}" not found in Petdex manifest. Trying community CLI install via npx codex-pets...`,
		);
		try {
			const { execFileSync } = await import("node:child_process");
			execFileSync("npx", ["-y", "codex-pets", "add", slug], { stdio: "ignore" });

			const defaultPetsDir = resolvePetdexPetDir(join(homedir(), ".codex", "pets"), slug);
			const destDir = process.env.PI_POKEPET_PETDEX_DIR
				? resolvePetdexPetDir(process.env.PI_POKEPET_PETDEX_DIR, slug)
				: null;
			if (defaultPetsDir && destDir && existsSync(defaultPetsDir)) {
				mkdirSync(destDir, { recursive: true });
				const petJson = readFileSync(join(defaultPetsDir, "pet.json"));
				writeFileNoSymlink(join(destDir, "pet.json"), petJson);

				const meta = JSON.parse(petJson.toString("utf8"));
				const spritePath = validateSpritesheetPath(meta.spritesheetPath);
				const src = spritePath ? resolveContainedPath(defaultPetsDir, spritePath) : null;
				const dst = spritePath ? resolveContainedPath(destDir, spritePath) : null;
				if (src && dst && existsSync(src)) {
					mkdirSync(dirname(dst), { recursive: true });
					writeFileNoSymlink(dst, readFileSync(src));
				} else if (existsSync(join(defaultPetsDir, "spritesheet.webp"))) {
					writeFileNoSymlink(join(destDir, "spritesheet.webp"), readFileSync(join(defaultPetsDir, "spritesheet.webp")));
				}
			}
		} catch (err) {
			throw new Error(
				`Failed to install pet "${slug}" via community CLI: ${err instanceof Error ? err.message : String(err)}`,
			);
		}

		invalidatePetCache(slug);
		const pet = loadLocalPetdexPet(slug);
		if (!pet) throw new Error(`Installed pet "${slug}" via community CLI, but local validation failed`);
		return pet;
	}

	// Validate pet.json before downloading the spritesheet.
	const petJsonRes = await downloadBytes(entry.petJsonUrl, MAX_TEXT_BYTES);
	let metadata: PetdexMetadata;
	let validated = false;
	try {
		const parsed = validatePetJson(JSON.parse(petJsonRes.bytes.toString("utf8")));
		validated = true;
		metadata = { ...parsed, id: entry.slug, displayName: entry.displayName };
	} catch {
		metadata = {
			id: entry.slug,
			displayName: entry.displayName,
			description: `${entry.displayName} from Petdex.`,
			spritesheetPath: "spritesheet.webp",
		};
	}
	const spriteRes = await downloadBytes(entry.spritesheetUrl);
	if (!validated) {
		metadata = {
			...metadata,
			spritesheetPath: `spritesheet${extFromUrlOrType(entry.spritesheetUrl, spriteRes.contentType)}`,
		};
	}

	const dir = resolvePetdexPetDir(PETDEX_PETS_DIR, entry.slug);
	if (!dir) throw new Error(`Invalid manifest pet slug "${entry.slug}"`);
	mkdirSync(dir, { recursive: true });
	rmSync(join(dir, "spritesheet.webp"), { force: true });
	rmSync(join(dir, "spritesheet.png"), { force: true });
	const spriteDest = resolveContainedPath(dir, metadata.spritesheetPath);
	if (!spriteDest) throw new Error(`Invalid spritesheetPath "${metadata.spritesheetPath}"`);
	writeFileNoSymlink(join(dir, "pet.json"), `${JSON.stringify(metadata, null, 2)}\n`);
	// Re-verify containment immediately before writing the spritesheet.
	const rechecked = resolveContainedPath(dir, metadata.spritesheetPath);
	if (!rechecked || rechecked !== spriteDest) throw new Error(`Invalid spritesheetPath "${metadata.spritesheetPath}"`);
	mkdirSync(dirname(spriteDest), { recursive: true });
	writeFileNoSymlink(spriteDest, spriteRes.bytes);

	invalidatePetCache(entry.slug);
	const pet = loadLocalPetdexPet(entry.slug);
	if (!pet) throw new Error(`Installed ${entry.slug}, but local validation failed`);
	return pet;
}

/** Delete a pet dir only when the slug resolves inside `root`. Returns true if removed. */
export function uninstallPetdexPet(slug: string, root: string = PETDEX_PETS_DIR): boolean {
	const dir = resolvePetdexPetDir(root, slug);
	if (!dir) return false;
	rmSync(dir, { recursive: true, force: true });
	invalidatePetCache(slug);
	return true;
}
