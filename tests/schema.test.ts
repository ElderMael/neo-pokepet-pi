import "./helpers/home.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { resolveConfig } from "../extensions/config.ts";
import { FETCH_TIMEOUT_MS, POLL_INTERVAL_MS } from "../extensions/limits.ts";

const schema = JSON.parse(readFileSync("neopokepetpi.schema.json", "utf8"));
const example = JSON.parse(readFileSync("neopokepetpi.json", "utf8"));
const ajv = new Ajv2020({ strict: false });
const validate = ajv.compile(schema);

describe("neopokepetpi.schema.json", () => {
	test("is a valid 2020-12 schema", () => {
		assert.equal(ajv.validateSchema(schema), true);
		assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
	});

	test("tracked example validates and resolves through the loader", () => {
		assert.equal(validate(example), true, JSON.stringify(validate.errors));
		const { $schema: _ignored, ...rest } = example;
		assert.deepEqual(resolveConfig(rest), {
			...resolveConfig(rest),
			feed: { amount: 30 },
			dialog: { placement: "belowEditor", position: "right" },
			zoom: 1,
		});
		assert.equal(resolveConfig(example).customBars.length, 2);
	});

	test("should document polled bars.enabled and reject poll config keys", () => {
		// given: the schema, poll defaults, and poll-shaped config keys
		const enabled = schema.properties.bars.properties.enabled;
		// when: inspecting the documented defaults
		// then: enabled describes per-window polled/last-good/heuristic
		// behaviour and poll defaults stay code constants, not keys
		assert.match(enabled.description, /per-window/);
		assert.match(enabled.description, /last-good/);
		assert.match(enabled.description, /5-minute interval/);
		assert.equal(POLL_INTERVAL_MS, 300_000);
		assert.equal(FETCH_TIMEOUT_MS, 5_000);
		assert.equal(validate({ bars: { pollIntervalMs: 300_000 } }), false);
		assert.equal(validate({ bars: { poll: { interval: 300_000 } } }), false);
		assert.equal(validate({ bars: { enabled: { h5: true, week: true } } }), false);
	});

	test("rejects out-of-bounds values", () => {
		for (const bad of [
			{ feed: { amount: 101 } },
			{ zoom: 2.1 },
			{ zoom: 0.55 },
			{ dialog: { position: "side" } },
			{ bars: { cells: { energy: 33 } } },
			{ bars: { thresholds: [{ pct: 101 }] } },
			{ customBars: [{ id: "x", label: "x", source: "h5", window: 43201 }] },
			{ customBars: [{ id: "x", label: "x", source: "nope" }] },
			{ nope: true },
		]) {
			assert.equal(validate(bad), false, JSON.stringify(bad));
		}
	});
});
