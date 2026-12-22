import assert from "node:assert/strict";
import { test } from "node:test";
import { byeTeams, lineupWarnings, ruleWarnings, seasonRounds, type BoardMatch, type BoardPlayer, type Category, type InterclubBoard } from "./club.ts";

const player = (n: number): BoardPlayer => ({
  id: `p${n}`, name: `P${n}`, ranking: "D0", index: { men: n }, teams: [], weekdays: [], absences: [], availability: {},
});
const match = (team: string, players: (number | null)[], category: Category = "men", more: Partial<BoardMatch> = {}): BoardMatch => ({
  id: `${category}-${team}-${more.date ?? ""}`, date: "2026-10-02", time: null, week: "03", category, team: `Club ${team}`, opponent: null, is_home: true,
  division: null, score: null, team_id: null, size: category === "men" ? 4 : 3, published: null, note: null,
  lineup: players.flatMap((n, i) => (n ? [{ player: `p${n}`, position: i + 1, status: "pending" as const }] : [])), ...more,
});
const board = (...matches: BoardMatch[]): InterclubBoard => ({ matches, players: Array.from({ length: 12 }, (_, i) => player(i + 1)) });
const kinds = (b: InterclubBoard, i: number) => ruleWarnings(b, b.matches[i]).map((w) => w.kind);

test("C.22.1.4: the third player who really plays counts, not the one on place 3", () => {
  assert.deepEqual(kinds(board(match("A", [1, 2, 3, 4]), match("B", [5, 6, 7, 8])), 1), []);
  // Place 2 of the A team is empty: 1, 3 and 7 play, so index 5 and 6 are too strong for the B team.
  assert.deepEqual(kinds(board(match("A", [1, null, 3, 7]), match("B", [5, 6, 8, 9])), 1), ["higher", "higher"]);
});

test("C.25.6 and C.25.7: the least number of players", () => {
  assert.deepEqual(kinds(board(match("A", [1, 2])), 0), ["tooFew"]);
  assert.deepEqual(kinds(board(match("A", [1, 2, 3])), 0), []);
  assert.deepEqual(kinds(board(match("A", [1])), 0), ["tooFew"]);
  assert.deepEqual(kinds(board(match("A", [])), 0), [], "nothing filled in yet is no error");
});

test("cup and leisure have no index rules, and cup rounds go by date", () => {
  for (const c of ["cup", "leisure"] as const) {
    assert.deepEqual(kinds(board(match("A", [9, 8, 7], c), match("B", [1, 2, 3], c)), 1), []);
  }
  const later = { date: "2026-11-20" };
  const cups = board(match("A", [1, 2, 3], "cup"), match("B", [1, 2, 3], "cup", later));
  assert.deepEqual(lineupWarnings(cups, cups.matches[0]), [], "week 3 of two cups is not the same round");
  const rounds = seasonRounds(cups.matches.map((m) => ({ event_id: m.id, date: m.date, week: m.week, category: m.category, complete: false, published: false })));
  assert.deepEqual(rounds.map((r) => [r.key, r.week]), [["cup-d2026-09-28", null], ["cup-d2026-11-16", null]]);
});

test("statuses: recreational, reserve after three matches, and one dual affiliation per team", () => {
  const b = board(match("A", [1, 2, 3, 4]), match("A", [1, 2, 3], "cup"));
  b.players[0].status = "recreational";
  b.players[1] = { ...b.players[1], status: "reserve", official: 3 };
  b.players[2] = { ...b.players[2], dual: true, status: "reserve", official: 2 };
  b.players[3].dual = true;
  assert.deepEqual(kinds(b, 0), ["recreational", "reserveLimit", "dual"]);
  assert.deepEqual(kinds(b, 1), [], "the cup has its own rules");
});

test("cup squad: five players for the season, and never two teams of the same cup", () => {
  const division = "Beker van Limburg - Heren";
  const b = board(match("A", [1, 7, 9], "cup", { division }));
  const played = (nr: number, team: string, div = division) => { b.players[nr - 1].cup = [{ team: `Club ${team}`, division: div }]; };
  for (const nr of [1, 2, 3, 4]) played(nr, "A");
  played(9, "B");
  // Four players are used, 7 is the fifth, 9 the sixth and already in the B team.
  assert.deepEqual(kinds(b, 0), ["cupOther", "cupSquad"]);
  b.matches[0].division = "Beker van België - Heren";
  assert.deepEqual(kinds(b, 0), []);
});

test("C.36.2: a team without a match between its other matches is bye", () => {
  const list = (["01", "02", "03"] as const).flatMap((week, i) => ["A", "B"].filter((team) => !(team === "B" && week === "02")).map((team) => (
    { event_id: week + team, date: `2026-10-0${i * 3 + 1}`, week, category: "men" as Category, complete: false, published: false, team }
  )));
  const rounds = seasonRounds(list);
  assert.deepEqual(rounds.map((r) => byeTeams(rounds, r)), [[], ["B"], []]);
});
