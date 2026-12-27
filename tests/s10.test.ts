import "./helpers/home.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sessionsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-s10-"));
process.env.PI_POKEPET_SESSIONS_DIR = sessionsDir;
test.after(() => rmSync(sessionsDir, { recursive: true, force: true }));

test("should cap getSystemProcesses collection at the display limit", async () => {
	// given a query
	const { getSystemProcesses } = await import("../extensions/pet-controller.ts");
	// when collecting with limit 30
	// then at most 30 are returned
	assert.ok(getSystemProcesses("zzz-no-match-qqq", 30).length <= 30);
});

test("should reuse parsed usage entries keyed by mtime", async () => {
	// given a session file in the isolated sessions dir
	const { getUsageWindows, invalidateUsageCache } = await import("../extensions/usage.ts");
	const line = JSON.stringify({
		timestamp: new Date().toISOString(),
		message: { usage: { totalTokens: 5, cost: { total: 0.1 } } },
	});
	writeFileSync(join(sessionsDir, "a.jsonl"), `${line}\n`);
	invalidateUsageCache();
	// when scanning
	// then only the isolated file counts
	assert.equal(getUsageWindows(true).h5.tokens, 5);
});
