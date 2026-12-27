import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

test("should fingerprint first, quantise energy and reuse intent cache by lowercase key", () => {
	// given sources
	const petdex = read("extensions/petdex.ts");
	const mgr = read("extensions/electron-manager.ts");
	const content = read("extensions/content.ts");
	// when loading, broadcasting and detecting
	// then the hit precedes resolution, energy is rounded, and the
	// intent cache evicts one oldest entry keyed by lowercase command
	assert.ok(
		petdex.indexOf("const hit = petCache.get(safeSlug)") < petdex.indexOf("resolvePetdexPetDir(PETDEX_PETS_DIR"),
	);
	assert.match(mgr, /energy: Math\.round\(payload\.energy\)/);
	assert.match(content, /intentCache\.delete\(intentCache\.keys\(\)\.next\(\)\.value!\)/);
	assert.doesNotMatch(content, /intentCache\.clear\(\)/);
	assert.match(content, /const key = cmd\.toLowerCase\(\)/);
});

test("should slice each frame once and memoise manifest and spritesheet", () => {
	// given sources
	const renderer = read("extensions/petdex-renderer.ts");
	const fn = renderer.slice(renderer.indexOf("export async function renderPetdexPetForColumns"));
	const petdex = read("extensions/petdex.ts");
	const mgr = read("extensions/electron-manager.ts");
	// when rendering, fetching the manifest and serving spritesheets
	// then bounds come from decoded with offsets, and both caches are memoised
	assert.equal((fn.match(/sliceRaw\(/g) ?? []).length, 1);
	assert.match(fn, /visiblePixelBounds\([\s\S]*?frame\.left,\s*frame\.top/);
	assert.match(petdex, /manifestMemory/);
	assert.match(mgr, /spritesheetPetMemo/);
});
