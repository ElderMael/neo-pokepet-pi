import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const changelog = readFileSync("CHANGELOG.md", "utf8");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

const semverHeadings = [...changelog.matchAll(/^## (\d+)\.(\d+)\.(\d+) /gm)].map((m) => [
	Number(m[1]),
	Number(m[2]),
	Number(m[3]),
]);

describe("CHANGELOG.md", () => {
	test("## X.Y.Z sections are sorted descending by semver", () => {
		assert.ok(semverHeadings.length > 0);
		for (let i = 1; i < semverHeadings.length; i++) {
			const prev = semverHeadings[i - 1];
			const curr = semverHeadings[i];
			assert.ok(
				prev[0] > curr[0] ||
					(prev[0] === curr[0] && prev[1] > curr[1]) ||
					(prev[0] === curr[0] && prev[1] === curr[1] && prev[2] > curr[2]),
				`expected ${prev} above ${curr}`,
			);
		}
	});

	test("Unreleased sections precede all released sections but the top one", () => {
		const semverIdx = [...changelog.matchAll(/^## \d+\.\d+\.\d+ /gm)].map((m) => m.index);
		assert.ok(semverIdx.length > 1);
		for (const m of changelog.matchAll(/^## Unreleased /gm)) {
			assert.ok(
				m.index > semverIdx[0] && m.index < semverIdx[1],
				`Unreleased at ${m.index} not between top two releases`,
			);
		}
	});

	test("top section matches package.json version", () => {
		assert.equal(semverHeadings[0].join("."), pkg.version);
	});
});
