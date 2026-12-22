import assert from "node:assert/strict";
import { test } from "node:test";
import { readXlsx, writeXlsx } from "./xlsx.ts";

test("text, numbers and amounts survive a round trip", () => {
  const rows = readXlsx(writeXlsx([["Naam", "Aantal", "Bedrag"], ["Jan & <co>", 3, { cents: 125050 }], ["", 0, { cents: -5 }]]));
  assert.deepEqual(rows, [["Naam", "Aantal", "Bedrag"], ["Jan & <co>", "3", "1250.50"], ["", "0", "-0.05"]]);
});
