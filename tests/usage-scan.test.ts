import "./helpers/home.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sessionsDir = mkdtempSync(join(tmpdir(), "neo-pokepet-pi-usage-scan-"));
process.env.PI_POKEPET_SESSIONS_DIR = sessionsDir;

function entry(ageMs: number, tokens: number): string {
	const ts = new Date(Date.now() - ageMs).toISOString();
	return JSON.stringify({ timestamp: ts, message: { usage: { totalTokens: tokens, cost: { total: 0 } } } });
}

function writeSession(name: string, lines: string[]): string {
	const path = join(sessionsDir, name);
	writeFileSync(path, `${lines.join("\n")}\n`);
	return path;
}

test.after(() => {
	rmSync(sessionsDir, { recursive: true, force: true });
});

test("should keep file cache hits above the old 200-file cap", async () => {
	// given 201 session files parsed once, each with 1 token
	const { getUsageWindows, invalidateUsageCache } = await import("../extensions/usage.ts");
	const fixed = new Date("2020-01-01T00:00:00.000Z");
	const paths: string[] = [];
	for (let i = 0; i < 201; i++) {
		const path = writeSession(`many-${i}.jsonl`, [entry(60_000, 1)]);
		utimesSync(path, fixed, fixed);
		paths.push(path);
	}
	invalidateUsageCache();
	// when scanning, then rewriting every file with 2 tokens at the same mtime/size
	assert.equal(getUsageWindows(true).week.tokens, 201);
	for (const path of paths) {
		writeFileSync(path, `${entry(60_000, 2)}\n`);
		utimesSync(path, fixed, fixed);
	}
	// then all 201 stay cache hits and the stale 1-token entries are kept
	assert.equal(getUsageWindows(true).week.tokens, 201);
});

test("should prune entries older than 7 days on parse", async () => {
	// given a file with a 10-day-old and a 1-hour-old entry
	const { invalidateUsageCache, parseFile } = await import("../extensions/usage.ts");
	const path = writeSession("prune.jsonl", [entry(10 * 86_400_000, 999), entry(3600_000, 10)]);
	invalidateUsageCache();
	// when parsing it
	const entries = parseFile(path, Date.now());
	// then only the in-window entry is kept
	assert.equal(entries.length, 1);
	assert.equal(entries[0]?.tokens, 10);
});

test("should cap the session walk depth", async () => {
	// given files at depth 4 and depth 5
	const { listSessionFiles } = await import("../extensions/usage.ts");
	mkdirSync(join(sessionsDir, "a/b/c/d/e"), { recursive: true });
	writeSession("a/b/c/d/depth4.jsonl", [entry(60_000, 20)]);
	writeSession("a/b/c/d/e/depth5.jsonl", [entry(60_000, 40)]);
	// when listing session files
	const files = listSessionFiles();
	// then depth 4 is included and depth 5 is not
	assert.ok(files.some((f) => f.endsWith("depth4.jsonl")));
	assert.ok(!files.some((f) => f.endsWith("depth5.jsonl")));
});

test("should cap the session walk file count", async () => {
	// given more than 5000 session files in total
	const { listSessionFiles } = await import("../extensions/usage.ts");
	for (let i = 0; i < 5001; i++) {
		writeFileSync(join(sessionsDir, `scan-${i}.jsonl`), `${entry(60_000, 1)}\n`);
	}
	// when listing session files
	const files = listSessionFiles();
	// then at most 5000 are returned
	assert.equal(files.length, 5000);
});
