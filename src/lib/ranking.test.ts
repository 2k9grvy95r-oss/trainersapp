import assert from "node:assert/strict";
import { test } from "node:test";
import { rankingStep } from "./ranking.ts";

test("one ranking up or down is one step", () => {
  const ladder = ["A", "B0", "B2", "B4", "B6", "C0", "C2", "C4", "C6", "D0", "D2", "D4", "D6", "E0", "E2", "E4", "E6", "F", "NG"];
  assert.deepEqual(ladder.map(rankingStep), ladder.map((_, i) => i));
  assert.equal(rankingStep("A12"), 0);
  assert.equal(rankingStep("?"), null);
});
