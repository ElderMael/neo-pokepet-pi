import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { resolveConfig } from "../extensions/config.ts";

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
