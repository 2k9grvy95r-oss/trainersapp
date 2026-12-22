import assert from "node:assert/strict";
import { test } from "node:test";
import { parseResult } from "./fitness.ts";

test("test results as typed", () => {
  assert.equal(parseResult("3,85"), 3.85);
  assert.equal(parseResult(" 185 "), 185);
  assert.equal(parseResult("-4"), -4);
  for (const bad of ["", "1.234,5", "3m85", "12345", "3,855"]) assert.equal(parseResult(bad), null, bad);
});
