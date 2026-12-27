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

	test("Unreleased sections precede all released sections", () => {
		const firstSemver = changelog.search(/^## \d+\.\d+\.\d+ /m);
		assert.ok(firstSemver >= 0);
		for (const m of changelog.matchAll(/^## Unreleased /gm)) {
			assert.ok(m.index < firstSemver, `Unreleased at ${m.index} after first release`);
		}
	});

	test("top section matches package.json version", () => {
		assert.equal(semverHeadings[0].join("."), pkg.version);
	});
});
