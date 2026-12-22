import assert from "node:assert/strict";
import { test } from "node:test";
import { handicapRankings, handicapStart } from "./handicap.ts";

// First row of the printed tables: what each ranking gets against an A-player, and against a B0.
const MEN_A = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9];
const WOMEN_A = [1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 8, 8, 9];

test("handicap: the official tables for men and women", () => {
  for (const [row, women] of [[MEN_A, false], [WOMEN_A, true]] as const) {
    const list = handicapRankings(women);
    assert.equal(list.length, row.length + 1);
    // Every row of the table is the first one, moved to the player's own ranking.
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        assert.deepEqual(handicapStart(list[a], list[b], women), [0, row[b - a - 1]], `${list[a]}-${list[b]}`);
        assert.deepEqual(handicapStart(list[b], list[a], women), [row[b - a - 1], 0]);
      }
    }
  }
});

test("handicap: same ranking, A with a number, not ranked", () => {
  assert.deepEqual(handicapStart("C2", "C2", false), [0, 0]);
  assert.deepEqual(handicapStart("A12", "B0", false), [0, 1]);
  assert.deepEqual(handicapStart(null, "E6", false), [1, 0]);
  assert.deepEqual(handicapStart("NC", "NG", true), [0, 0]);
});
