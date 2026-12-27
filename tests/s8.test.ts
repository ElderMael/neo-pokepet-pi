import "./helpers/home.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { splitEyes, swayFor } from "../extensions/mons.ts";
import { CACHE_VERSION, PETDEX_ROW_STATES, validateAtlasDimensions } from "../extensions/petdex-atlas.ts";

test("should share one atlas CACHE_VERSION and explicit row order", () => {
	// given the atlas
	// when reading its contract
	// then one version and rows in order
	assert.equal(CACHE_VERSION, 7);
	assert.equal(PETDEX_ROW_STATES[1], "runRight");
	assert.equal(PETDEX_ROW_STATES[2], "runLeft");
	assert.throws(() => validateAtlasDimensions(100, 100));
	assert.deepEqual(validateAtlasDimensions(256, 288), { frameWidth: 32, frameHeight: 32 });
});

test("should share swayFor and splitEyes between small and large frames", () => {
	// given a mood/index
	// when computing sway / splitting eyes
	// then both builders use the same table and 3-char contract
	assert.equal(swayFor("happy", 2, true), 2);
	assert.equal(swayFor("happy", 2, false), 0);
	assert.deepEqual(splitEyes("o.o"), ["o", "o"]);
	assert.throws(() => splitEyes("oo"));
});
