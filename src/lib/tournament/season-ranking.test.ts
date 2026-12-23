import assert from "node:assert/strict";
import { test } from "node:test";
import * as e from "./engine.ts";
import { placePoints, seasonRanking } from "./season-ranking.ts";

test("points per place: the table of H.4.2", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8, 9, 16, 17, 32, 33].map((p) => placePoints(p, 40)), [72, 60, 48, 48, 36, 36, 24, 24, 12, 12, 0]);
  assert.deepEqual([1, 2, 3, 5, 9].map((p) => placePoints(p, 15)), [48, 36, 24, 12, 0]);
  assert.deepEqual([1, 2, 3].map((p) => placePoints(p, 3)), [24, 12, 9]);
  assert.equal(placePoints(1, 16, true), 72); // women: half the number of players
  assert.equal(placePoints(1, 3, true), 24);
  assert.deepEqual([1, 2, 3].map((p) => placePoints(p, 40, false, [10, 5])), [10, 5, 0]);
});

/** A finished series in one group: player 0 wins everything, then player 1 ... */
function tournament(name: string, ids: string[]) {
  const s = e.emptyState({ name });
  const run = (fn: (tx: e.Tx) => void) => fn(new e.Tx(s));
  run((tx) => e.addSeries(tx, { name: "Reeks C" }));
  const id = s.series[0].id;
  ids.forEach((m) => run((tx) => e.addPlayer(tx, id, { last_name: `Speler ${m}`, member_id: m, ranking: "C2", club_name: "Club" })));
  run((tx) => e.updateSeries(tx, id, { group_size: 8, qualifiers: 0 }));
  run((tx) => e.drawSeries(tx, id, 1));
  const rank = (entry: string | null) => ids.indexOf(s.entries.find((x) => x.id === entry)!.member_id!);
  for (const m of [...s.matches]) run((tx) => e.recordResult(tx, m.id, { sets: Array.from({ length: 3 }, () => (rank(m.player1_id) < rank(m.player2_id) ? [11, 5] : [5, 11]) as [number, number]) }));
  return s;
}

test("ranking over several tournaments: the best results count, ties share a place", () => {
  const states = [tournament("T1", ["1", "2", "3"]), tournament("T2", ["2", "1", "3"]), tournament("T3", ["1", "2", "4"])];
  const [table] = seasonRanking(states, { best: 2, perSeries: true });
  assert.equal(table.series, "Reeks C");
  assert.deepEqual(table.rows.map((r) => [r.place, r.member_id, r.points]), [[1, "1", 48], [2, "2", 36], [3, "3", 18], [4, "4", 9]]);
  assert.equal(Object.keys(table.rows[0].results).length, 3);
  const all = seasonRanking(states, { best: 8, perSeries: false, points: [3, 2, 1] });
  assert.deepEqual(all[0].rows.map((r) => r.points), [8, 7, 2, 1]);
});

test("doubles: both players get the points, only in the ranking per series", () => {
  const s = e.emptyState({ name: "T" });
  const run = (fn: (tx: e.Tx) => void) => fn(new e.Tx(s));
  run((tx) => e.addSeries(tx, { name: "Dubbel" }));
  const id = s.series[0].id;
  for (const [a, b] of [["1", "2"], ["3", "4"]]) run((tx) => e.addPlayer(tx, id, { last_name: a, member_id: a }, { last_name: b, member_id: b }));
  run((tx) => e.drawSeries(tx, id, 1));
  run((tx) => e.recordResult(tx, s.matches[0].id, { sets: [[11, 1], [11, 1], [11, 1]] }));
  const [table] = seasonRanking([s], { best: 8, perSeries: true, points: [3, 2] });
  assert.deepEqual(table.rows.map((r) => r.points), [3, 3, 2, 2]);
  assert.deepEqual(table.rows.map((r) => r.member_id).sort(), ["1", "2", "3", "4"]);
  assert.deepEqual(seasonRanking([s], { best: 8, perSeries: false }), []);
});
