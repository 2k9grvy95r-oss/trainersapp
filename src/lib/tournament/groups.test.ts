// Group standings: VTTL rules for ties and forfeits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { standings, type ScoredMatch } from "./groups.ts";

/** A match from "A>B" with set scores seen from the winner, e.g. win("A", "B", "11-5 11-5 11-5"). */
function win(w: string, l: string, sets: string): ScoredMatch {
  const parsed = sets.split(" ").map((x) => x.split("-").map(Number) as [number, number]);
  return { player1_id: w, player2_id: l, winner_id: w, sets: parsed, walkover: 0 };
}
const forfeit = (w: string, l: string): ScoredMatch => ({ player1_id: w, player2_id: l, winner_id: w, sets: [], walkover: 1 });
const order = (rows: { player_id: string }[]) => rows.map((r) => r.player_id).join("");
const S3 = "11-5 11-5 11-5";

test("most match points first: 2 for a win, 1 for a loss", () => {
  const rows = standings(["A", "B", "C"], [win("C", "A", S3), win("C", "B", S3), win("B", "A", S3)]);
  assert.equal(order(rows), "CBA");
  assert.deepEqual(rows.map((r) => r.matchPoints), [4, 3, 2]);
});

test("2 players tied: their mutual match decides", () => {
  // A and B both win 2; B beat A, although A has the better sets overall.
  const ms = [win("B", "A", "11-9 9-11 11-9 9-11 11-9"), win("A", "C", S3), win("A", "D", S3), win("C", "B", S3), win("B", "D", S3), win("D", "C", S3)];
  assert.equal(order(standings(["A", "B", "C", "D"], ms)).slice(0, 2), "BA");
});

test("3 players tied: sets ratio between them", () => {
  // A>B 3-0, B>C 3-1, C>A 3-2: sets A 5/3, C 4/5, B 3/4.
  const ms = [win("A", "B", S3), win("B", "C", "11-5 11-5 5-11 11-5"), win("C", "A", "11-5 5-11 11-5 5-11 11-5")];
  assert.equal(order(standings(["A", "B", "C"], ms)), "ACB");
});

test("3 players tied with equal sets: points ratio between them", () => {
  const ms = [win("A", "B", "11-1 11-1 1-11 11-1"), win("B", "C", "11-9 11-9 9-11 11-9"), win("C", "A", "11-5 11-5 5-11 11-5")];
  // Sets all 4-4, so the points between them decide.
  const rows = standings(["A", "B", "C"], ms);
  const r = (x: (typeof rows)[number]) => x.pointsWon / x.pointsLost;
  assert.ok(r(rows[0]) >= r(rows[1]) && r(rows[1]) >= r(rows[2]));
  assert.equal(order(rows), "ACB");
});

test("nothing played yet: draw order", () => {
  assert.equal(order(standings(["C", "A", "B"], [], { strength: new Map([["A", 9]]) })), "CAB");
});

test("lasting tie: the lowest ranked player first, then the lot", () => {
  const ms = [win("A", "B", "11-5 11-5 5-11 11-5"), win("B", "C", "11-5 11-5 5-11 11-5"), win("C", "A", "11-5 11-5 5-11 11-5")];
  const strength = new Map([["A", 3], ["B", 10], ["C", 6]]); // B weakest (e.g. E0), A strongest
  assert.equal(order(standings(["A", "B", "C"], ms, { strength })), "BCA");
  const same = new Map([["A", 5], ["B", 5], ["C", 5]]);
  const lot = order(standings(["A", "B", "C"], ms, { strength: same }));
  assert.equal(order(standings(["C", "B", "A"], ms, { strength: same })), lot, "the lot is the same everywhere");
});

test("forfeit: the player is struck, ranked last, and their matches do not count for the others", () => {
  // D beat B, then lost by forfeit against A. Without D, A, B and C each have 1 win.
  const ms = [win("D", "B", S3), forfeit("A", "D"), win("A", "B", S3), win("B", "C", S3), win("C", "A", S3), win("C", "D", S3)];
  const rows = standings(["A", "B", "C", "D"], ms);
  assert.equal(rows[3].player_id, "D");
  assert.equal(rows[3].withdrawn, true);
  assert.ok(rows.slice(0, 3).every((r) => !r.withdrawn && r.played === 2));
  assert.deepEqual(rows.slice(0, 3).map((r) => r.matchPoints), [3, 3, 3]);
});
