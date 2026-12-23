// Tests for the tournament rules. Run: npm run test:tournament (node --test, types are stripped by Node).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as e from "./engine.ts";
import { seededSlots, separateClubs } from "./knockout.ts";
import { byStrength } from "./ranking.ts";

const RANKS = ["C0", "C2", "C4", "C6", "D0", "D2", "D4", "D6", "E0", "E2"];

function fixture(n = 10): e.TabtTournament {
  return {
    tabt_id: 9001, name: "Testtornooi", date_from: "2027-01-10", date_to: "2027-01-10", venue: "Zaal", season: 27,
    series: [{
      tabt_id: 501, name: "Heren C", gender: "H",
      players: Array.from({ length: n }, (_, i) => ({
        member_id: String(100000 + i), first_name: `Speler${i}`, last_name: `NAAM${i}`,
        ranking: RANKS[i % RANKS.length], club_code: `CL${i % 4}`, club_name: `Club ${i % 4}`,
      })),
    }],
  };
}

/** Run one action on the state, like the app does before saving with tournament_apply. */
function act<T>(s: e.State, fn: (tx: e.Tx) => T, now = new Date()): T {
  return fn(new e.Tx(s, now));
}

function setup(n?: number) {
  const s = e.emptyState();
  act(s, (tx) => e.importTabt(tx, fixture(n)));
  return { s, seriesId: s.series[0].id };
}

const sv = (s: e.State, id: string) => e.seriesView(s, id);
const play = (s: e.State, m: { id: string; version: number }) =>
  act(s, (tx) => e.recordResult(tx, m.id, { sets: [[11, 7], [9, 11], [11, 8], [11, 6]] }, m.version));
const playAll = (s: e.State, seriesId: string) => {
  for (let guard = 0; guard < 20; guard++) {
    const open = s.matches.filter((m) => m.series_id === seriesId && m.status === "ready");
    if (!open.length) return;
    for (const m of open) play(s, m);
  }
};

test("import: re-import updates players and drops those no longer registered", () => {
  const { s, seriesId } = setup(10);
  const f = fixture(10);
  f.series[0].players.pop();
  f.series[0].players[0].ranking = "B6";
  const sum = act(s, (tx) => e.importTabt(tx, f));
  assert.equal(sum.removed, 1);
  assert.equal(sv(s, seriesId).players[0].ranking, "B6");
});

test("changes for tournament_apply: deletes first, then parents before children", () => {
  const { s, seriesId } = setup(6);
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  const tx = new e.Tx(s);
  e.undoDraw(tx, seriesId);
  const list = tx.list();
  const firstUpsert = list.findIndex((c) => c.op === "upsert");
  assert.ok(list.slice(0, firstUpsert).every((c) => c.op === "delete"));
  assert.equal(list[0].t, "tournament_match");
  assert.equal(list.at(-1)!.t, "tournament_series");
  assert.equal(s.matches.length, 0);
});

test("full series: groups, knockout created automatically, final, CSV", () => {
  const { s, seriesId } = setup(10);
  act(s, (tx) => e.updateTournament(tx, { tables: 4 }));
  const absent = sv(s, seriesId).players.at(-1)!;
  act(s, (tx) => e.setAbsent(tx, absent.id, true));
  act(s, (tx) => e.drawSeries(tx, seriesId, 7));
  const view = sv(s, seriesId);
  assert.equal(view.stage, "groups");
  assert.deepEqual(view.groups.map((g) => g.standings.length), [3, 3, 3]);

  // Call a match, then try to call another one with the same player: refused.
  const g1 = view.groups[0].matches;
  act(s, (tx) => e.callMatch(tx, g1[0].id, 1, g1[0].version));
  const clash = g1.find((m) => m.player1_id === g1[0].player1_id && m.id !== g1[0].id)!;
  assert.throws(() => act(s, (tx) => e.callMatch(tx, clash.id, 2)), /speelt nog/);
  assert.throws(() => act(s, (tx) => e.callMatch(tx, g1[1].id, 1)), /bezet/);

  // Two devices entering the same match: the same result is fine, a different one is a conflict.
  const fresh = e.matchView(s, g1[0].id);
  play(s, fresh);
  assert.equal(play(s, fresh).same, true);
  assert.throws(() => act(s, (tx) => e.recordResult(tx, fresh.id, { walkover: 2 }, fresh.version)),
    (err: e.TournamentError) => err.status === 409 && (err.data!.conflict as e.MatchView).id === fresh.id);
  act(s, (tx) => e.recordResult(tx, fresh.id, { sets: [[11, 7], [9, 11], [11, 8], [11, 6]], overwrite: true }, fresh.version));

  for (const g of sv(s, seriesId).groups) for (const m of g.matches) if (m.status !== "done") play(s, m);
  let v = sv(s, seriesId);
  assert.equal(v.stage, "knockout");
  assert.equal(v.knockout.filter((m) => m.round === 8).length, 4); // 6 qualifiers -> 8 slots, 2 byes
  assert.equal(v.knockout.filter((m) => m.walkover === 2).length, 2);

  // A group result can no longer change once the knockout exists.
  const gm = v.groups[0].matches[0];
  assert.throws(() => act(s, (tx) => e.recordResult(tx, gm.id, { walkover: 2 }, gm.version)), /afvalschema/);

  playAll(s, seriesId);
  v = sv(s, seriesId);
  assert.equal(v.stage, "done");
  assert.ok(v.knockout.find((m) => m.round === 2)!.winner_id);
  assert.deepEqual(v.podium.map((r) => r.place), [1, 2, 3, 3]);

  const lines = e.resultsCsv(s).split("\r\n").filter(Boolean);
  assert.equal(lines.length, 9 + 5);
  assert.match(lines[0], /^T;27;9001;SEN;H;Heren C;;1;\d+;\d+;3-1$/);
});

test("set scores are checked", () => {
  assert.equal(e.validateSets([[11, 9], [11, 9], [12, 10]], 5), 1);
  assert.equal(e.validateSets([[9, 11], [11, 9], [3, 11], [10, 12]], 5), 2);
  assert.throws(() => e.validateSets([[11, 10], [11, 9], [11, 9]], 5), /geldige/);
  assert.throws(() => e.validateSets([[11, 9], [11, 9]], 5), /3 sets/);
  assert.throws(() => e.validateSets([[11, 9], [11, 9], [11, 9], [11, 9]], 5), /meer sets/);
  assert.throws(() => e.validateSets([[14, 10], [11, 9], [11, 9]], 5), /geldige/);
});

test("undo draw only while nothing is played", () => {
  const { s, seriesId } = setup(6);
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  act(s, (tx) => e.undoDraw(tx, seriesId));
  assert.equal(sv(s, seriesId).stage, "registration");
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  play(s, sv(s, seriesId).groups[0].matches[0]);
  assert.throws(() => act(s, (tx) => e.undoDraw(tx, seriesId)), /gespeeld/);
});

test("direct knockout with byes for the top seeds", () => {
  const { s, seriesId } = setup(6);
  act(s, (tx) => e.updateSeries(tx, seriesId, { format: "knockout" }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  const v = sv(s, seriesId);
  assert.equal(v.stage, "knockout");
  assert.equal(v.knockout.filter((m) => m.round === 8 && m.walkover === 2).length, 2);
  assert.ok(v.knockout.filter((m) => m.round === 4).some((m) => m.player1_id), "top seed already through to the semi-final");
});

test("direct knockout: clubmates apart in the first rounds, by swapping equal rankings only", () => {
  // Without the rule 4 meets 5 and 3 meets 6, all from the same club.
  const p = (id: number, club: string, rank: number) => ({ id, club, rank });
  const list = [p(1, "W", 1), p(2, "Y", 2), p(3, "X", 3), p(4, "X", 3), p(5, "X", 4), p(6, "X", 4), p(7, "Z", 4), p(8, "Z", 4)];
  const slots = separateClubs(seededSlots(list), (x) => x.club, (x) => x.rank);
  for (let i = 0; i < 8; i += 2) assert.notEqual(slots[i]!.club, slots[i + 1]!.club);
  assert.deepEqual(slots.map((x) => x!.rank), seededSlots(list).map((x) => x!.rank), "every place keeps its ranking");
  // No other ranking to swap with: the draw stays as it is.
  const fixed = [p(1, "X", 1), p(2, "X", 2)];
  assert.deepEqual(separateClubs(seededSlots(fixed), (x) => x.club, (x) => x.rank), seededSlots(fixed));
});

test("A-players are seeded by their number on the Belgian list", () => {
  const order = ["B0", "A12", "A", "A3"].map((ranking, i) => ({ ranking, member_id: String(i) })).sort(byStrength).map((x) => x.ranking);
  assert.deepEqual(order, ["A3", "A12", "A", "B0"]);
});

test("fill tables: round by round over the groups, never a player twice, own tables only", () => {
  const { s, seriesId } = setup(12);
  act(s, (tx) => e.updateTournament(tx, { tables: 10 }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 3));
  const view = sv(s, seriesId);
  assert.equal(view.groups.length, 4);
  act(s, (tx) => e.updateSeries(tx, seriesId, { start_time: "" }));
  let called = act(s, (tx) => e.fillTables(tx));
  assert.equal(called.length, 4);
  assert.deepEqual(called.map((c) => c.id).sort(), view.groups.map((g) => g.matches[0].id).sort());
  assert.deepEqual(called.map((c) => c.table).sort((a, b) => a - b), [1, 2, 3, 4]);
  assert.equal(act(s, (tx) => e.fillTables(tx)).length, 0);

  for (const c of called) act(s, (tx) => e.uncallMatch(tx, c.id));
  act(s, (tx) => e.updateSeries(tx, seriesId, { table_from: 7, table_to: 8 }));
  called = act(s, (tx) => e.fillTables(tx));
  assert.deepEqual(called.map((c) => c.table).sort(), [7, 8]);
});

test("fill tables waits for the start time and for the rest of a player", () => {
  const { s, seriesId } = setup(3);
  act(s, (tx) => e.updateSeries(tx, seriesId, { start_time: "2027-01-10T09:00:00Z" })); // 10:00 in Brussels
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  assert.equal(act(s, (tx) => e.fillTables(tx), new Date("2027-01-10T08:30:00Z")).length, 0);
  assert.match(e.playQueue(s, new Date("2027-01-10T08:30:00Z"))[0].wait!, /start 10:00/);
  const [c] = act(s, (tx) => e.fillTables(tx), new Date("2027-01-10T09:01:00Z"));
  assert.ok(c);

  act(s, (tx) => e.updateTournament(tx, { rest_minutes: 10 }));
  const finished = new Date("2027-01-10T09:20:00Z");
  act(s, (tx) => e.recordResult(tx, c.id, { sets: [[11, 1], [11, 1], [11, 1]] }), finished);
  assert.equal(act(s, (tx) => e.fillTables(tx), new Date(finished.getTime() + 60_000)).length, 0);
  assert.equal(act(s, (tx) => e.fillTables(tx), new Date(finished.getTime() + 11 * 60_000)).length, 1);
});

test("draw by hand: swap two players, move a player, refused once played", () => {
  const { s, seriesId } = setup(10);
  act(s, (tx) => e.drawSeries(tx, seriesId, 7));
  let view = sv(s, seriesId);
  assert.deepEqual(view.groups.map((g) => g.standings.length), [3, 3, 4]);
  const ids = (g: (typeof view.groups)[number]) => g.standings.map((r) => r.player_id);
  const [g1, g2, g3] = view.groups;
  const a = ids(g1)[1];
  const b = ids(g2)[2];
  const numbers = view.groups.flatMap((g) => g.matches.map((m) => m.number));

  act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: a, withPlayerId: b }));
  view = sv(s, seriesId);
  assert.equal(ids(view.groups[0])[1], b);
  assert.equal(ids(view.groups[1])[2], a);
  assert.deepEqual(view.groups.flatMap((g) => g.matches.map((m) => m.number)), numbers);
  assert.ok(!view.groups[0].matches.some((m) => m.player1_id === a || m.player2_id === a));

  const c = ids(g3)[3];
  act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: c, toGroupId: g1.id }));
  view = sv(s, seriesId);
  assert.deepEqual(view.groups.map((g) => g.standings.length), [4, 3, 3]);
  assert.deepEqual(view.groups.map((g) => g.matches.length), [6, 3, 3]);
  assert.deepEqual(view.groups.flatMap((g) => g.matches.map((m) => m.number)), Array.from({ length: 12 }, (_, i) => i + 1));
  act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[1])[0], toGroupId: g3.id }));
  view = sv(s, seriesId);
  assert.throws(() => act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[1])[0], toGroupId: g3.id })), /minstens 2/);
  act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[2])[3], toGroupId: g2.id }));

  view = sv(s, seriesId);
  play(s, view.groups[0].matches[0]);
  view = sv(s, seriesId);
  assert.throws(() => act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[1])[0], toGroupId: view.groups[2].id })), /al een poulewedstrijd/);
  assert.throws(() => act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[1])[0], withPlayerId: ids(view.groups[0])[2] })), /al een wedstrijd/);
  act(s, (tx) => e.movePlayer(tx, seriesId, { playerId: ids(view.groups[1])[0], withPlayerId: ids(view.groups[2])[0] }));
});

test("groups tied to a table: all their matches go to that table, one after the other", () => {
  const { s, seriesId } = setup(16);
  act(s, (tx) => e.updateTournament(tx, { tables: 10 }));
  act(s, (tx) => e.updateSeries(tx, seriesId, { group_size: 4, start_time: "" }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 5));
  act(s, (tx) => e.assignGroupTables(tx, seriesId, 5));
  let view = sv(s, seriesId);
  assert.deepEqual(view.groups.map((g) => g.table_no), [5, 6, 7, 8]);

  const called = act(s, (tx) => e.fillTables(tx));
  assert.deepEqual(called.map((c) => c.table).sort((a, b) => a - b), [5, 6, 7, 8]);
  assert.match(e.playQueue(s).find((m) => !m.blocked.length)!.wait!, /wacht op tafel/);

  play(s, e.matchView(s, called[0].id));
  const next = act(s, (tx) => e.fillTables(tx));
  assert.equal(next.length, 1);
  assert.equal(next[0].table, called[0].table);

  act(s, (tx) => e.setGroupTable(tx, view.groups[0].id, 2));
  assert.equal(sv(s, seriesId).groups[0].table_no, 2);
  act(s, (tx) => e.updateSeries(tx, seriesId, { table_from: 3, table_to: 4 }));
  act(s, (tx) => e.assignGroupTables(tx, seriesId));
  assert.deepEqual(sv(s, seriesId).groups.map((g) => g.table_no), [3, 4, 3, 4]);
  assert.throws(() => act(s, (tx) => e.assignGroupTables(tx, seriesId, 11)), /begintafel/);
  act(s, (tx) => e.clearGroupTables(tx, seriesId));
  view = sv(s, seriesId);
  assert.ok(view.groups.every((g) => g.table_no === null));
});

test("knockout after groups tied to tables is played on those tables", () => {
  const { s, seriesId } = setup(12);
  act(s, (tx) => e.updateTournament(tx, { tables: 10 }));
  act(s, (tx) => e.updateSeries(tx, seriesId, { group_size: 4, start_time: "" }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 2));
  act(s, (tx) => e.assignGroupTables(tx, seriesId, 6));
  for (const g of sv(s, seriesId).groups) for (const m of g.matches) play(s, e.matchView(s, m.id));
  const ko = sv(s, seriesId).knockout.filter((m) => m.status === "ready");
  assert.ok(ko.length);
  assert.deepEqual(ko[0].own_tables, [6, 7, 8]);
  const called = act(s, (tx) => e.fillTables(tx));
  assert.ok(called.length);
  for (const c of called) assert.ok([6, 7, 8].includes(c.table));
});

test("umpires: from the group, evenly; knockout: non-qualified first, then losers; officials", () => {
  const { s, seriesId } = setup(12);
  act(s, (tx) => e.updateSeries(tx, seriesId, { group_size: 4, qualifiers: 2 }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 4));
  let view = sv(s, seriesId);
  for (const g of view.groups) {
    const ids = new Set(g.standings.map((r) => r.player_id));
    const counts = new Map<string, number>();
    for (const m of g.matches) {
      const u = m.umpire!.entry_id!;
      assert.ok(ids.has(u), "umpire from the same group");
      assert.ok(![m.player1_id, m.player2_id].includes(u), "umpire does not play");
      counts.set(u, (counts.get(u) ?? 0) + 1);
    }
    const n = [...counts.values()];
    assert.ok(Math.max(...n) - Math.min(...n) <= 1 && counts.size === ids.size, "everybody umpires about as often");
    assert.deepEqual(g.matches.map((m) => m.group_match_no), [1, 2, 3, 4, 5, 6]);
  }
  const m0 = view.groups[0].matches[0];
  const other = view.groups[1].standings[0].player_id;
  act(s, (tx) => e.setUmpire(tx, m0.id, { entry_id: other }));
  assert.equal(e.matchView(s, m0.id).umpire!.entry_id, other);
  assert.throws(() => act(s, (tx) => e.setUmpire(tx, m0.id, { entry_id: m0.player1_id! })), /eigen wedstrijd/);
  act(s, (tx) => e.setUmpire(tx, m0.id, { name: "Jan Official" }));
  assert.equal(e.matchView(s, m0.id).umpire!.name, "Jan Official");
  act(s, (tx) => e.setUmpire(tx, m0.id, { auto: true }));
  assert.ok(e.matchView(s, m0.id).umpire!.entry_id);

  for (const g of sv(s, seriesId).groups) for (const m of g.matches) play(s, e.matchView(s, m.id));
  view = sv(s, seriesId);
  const qualified = new Set(view.groups.flatMap((g) => g.standings.slice(0, 2).map((r) => r.player_id)));
  const first = view.knockout.filter((m) => m.round === 8 && m.walkover !== 2);
  for (const m of first) assert.ok(m.umpire && !qualified.has(m.umpire.entry_id!), "first round: a player who did not qualify");
  for (const m of first) play(s, e.matchView(s, m.id));
  view = sv(s, seriesId);
  const semi = view.knockout.find((m) => m.round === 4 && m.status === "ready")!;
  const losers = view.knockout.filter((m) => m.round === 8 && m.status === "done" && m.walkover !== 2)
    .map((m) => (m.winner_id === m.player1_id ? m.player2_id : m.player1_id));
  assert.ok(losers.includes(semi.umpire!.entry_id), "later rounds: a loser of the round before");

  act(s, (tx) => e.updateTournament(tx, { officials: "An\nBert" }));
  act(s, (tx) => e.updateSeries(tx, seriesId, { umpire_mode: "officials" }));
  const names = sv(s, seriesId).knockout.filter((m) => m.status === "ready").map((m) => m.umpire!.name);
  assert.ok(names.every((n) => n === "An" || n === "Bert"));

  // Search finds an official and the matches they umpire, and a player's umpiring.
  const found = e.search(s, "bert").umpires;
  assert.equal(found.length, 1);
  assert.equal(found[0].name, "Bert");
  assert.ok(found[0].umpire.every((m) => m.umpire!.name === "Bert" && m.status !== "done"));
  assert.equal(found[0].umpire.length, names.filter((n) => n === "Bert").length);
  assert.equal(e.search(s, "12").umpires.length, 0);
});

// Everybody at a table now, by person; throws when somebody is there twice.
function atTables(s: e.State) {
  const seen = new Map<string, number>();
  for (const x of s.matches.filter((y) => y.status === "playing")) {
    const m = e.matchView(s, x.id);
    const ump = s.entries.find((p) => p.id === m.umpire?.entry_id);
    for (const k of [...m.player1!.keys, ...m.player2!.keys, ...(ump ? e.persons(ump).map(e.personKey) : [])]) {
      assert.ok(!seen.has(k), `${k} at table ${seen.get(k)} and ${m.table_no}`);
      seen.set(k, m.table_no!);
    }
  }
}

test("nobody plays or umpires at two tables at once, also over two series", () => {
  const f = fixture(16);
  f.series.push({ ...f.series[0], tabt_id: 502, name: "Heren C-D", players: f.series[0].players.slice(0, 11) });
  const s = e.emptyState();
  act(s, (tx) => e.importTabt(tx, f));
  act(s, (tx) => e.updateTournament(tx, { tables: 8 }));
  for (const [i, x] of s.series.entries()) act(s, (tx) => { e.updateSeries(tx, x.id, { start_time: null }); e.drawSeries(tx, x.id, i + 3); });
  for (let i = 0; i < 300; i++) {
    act(s, (tx) => e.fillTables(tx));
    atTables(s);
    const playing = s.matches.filter((m) => m.status === "playing");
    if (!playing.length) break;
    play(s, playing[i % playing.length]);
  }
  assert.ok(s.series.every((x) => x.stage === "done"), "nothing stays waiting for an umpire");
});

test("calling by hand: refused while a player umpires; a busy umpire is replaced, one chosen by hand is not", () => {
  const { s, seriesId } = setup(8);
  act(s, (tx) => e.updateSeries(tx, seriesId, { group_size: 4, start_time: null }));
  act(s, (tx) => e.updateTournament(tx, { tables: 4 }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  const [g1, g2] = sv(s, seriesId).groups.map((g) => g.matches);
  act(s, (tx) => e.callMatch(tx, g1[0].id, 1));
  const ump = e.matchView(s, g1[0].id).umpire!.entry_id!;
  const own = g1.find((m) => m.player1_id === ump || m.player2_id === ump)!;
  assert.throws(() => act(s, (tx) => e.callMatch(tx, own.id, 2)), /is scheids aan tafel 1|speelt nog/);
  const row = e.playQueue(s).find((m) => m.id === own.id)!;
  assert.ok(row.blocked.length || /is scheids aan tafel 1/.test(row.wait!));

  // The umpire of this match, chosen by hand, umpires at table 1: refused, and the queue says why.
  act(s, (tx) => e.setUmpire(tx, g2[0].id, { entry_id: ump }));
  assert.throws(() => act(s, (tx) => e.callMatch(tx, g2[0].id, 2)), /Scheidsrechter .* is scheids aan tafel 1/);
  assert.match(e.playQueue(s).find((m) => m.id === g2[0].id)!.wait!, /scheids aan tafel 1/);
  // Chosen by the app: somebody else takes over.
  s.matches.find((m) => m.id === g2[0].id)!.umpire_manual = false;
  act(s, (tx) => e.callMatch(tx, g2[0].id, 2));
  assert.notEqual(e.matchView(s, g2[0].id).umpire!.entry_id, ump);
  atTables(s);
  // At the table: nobody who is at another table can take over.
  assert.throws(() => act(s, (tx) => e.setUmpire(tx, g2[0].id, { entry_id: ump })), /is scheids aan tafel 1/);
});

test("kleine finale, podium, close with forfeit reasons, publish, search", () => {
  const { s, seriesId } = setup(8);
  act(s, (tx) => e.updateTournament(tx, { third_place: true }));
  act(s, (tx) => e.updateSeries(tx, seriesId, { format: "knockout" }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  let view = sv(s, seriesId);
  assert.equal(view.knockout.find((m) => m.round === 1)!.stage, "Kleine finale");
  for (let guard = 0; guard < 10; guard++) {
    view = sv(s, seriesId);
    const ready = view.knockout.filter((m) => m.status === "ready");
    if (!ready.length) break;
    for (const m of ready) {
      if (m.round === 8 && m.position === 0) act(s, (tx) => e.recordResult(tx, m.id, { walkover: 1, wo_reason: "Blessure tijdens de wedstrijd" }, m.version));
      else play(s, e.matchView(s, m.id));
    }
  }
  view = sv(s, seriesId);
  assert.equal(view.stage, "done");
  assert.deepEqual(view.podium.map((r) => r.place), [1, 2, 3, 4]);

  const wo = view.knockout.find((m) => m.walkover === 1)!;
  assert.equal(wo.wo_reason, "Blessure tijdens de wedstrijd");
  act(s, (tx) => e.closeSeries(tx, seriesId, { matches: { [wo.id]: "Niet verwittigd afwezig" } }));
  view = sv(s, seriesId);
  assert.ok(view.closed_at);
  assert.equal(view.knockout.find((m) => m.id === wo.id)!.wo_reason, "Niet verwittigd afwezig");
  const f = view.knockout.find((m) => m.round === 2)!;
  assert.throws(() => act(s, (tx) => e.recordResult(tx, f.id, { walkover: 1 }, f.version)), /afgesloten/);
  act(s, (tx) => e.reopenSeries(tx, seriesId));

  const photo = `${s.tournament.id}/${seriesId}-1700000000000.jpg`;
  act(s, (tx) => e.setPhoto(tx, seriesId, photo));
  assert.equal(sv(s, seriesId).photo_path, photo);
  assert.throws(() => act(s, (tx) => e.setPhoto(tx, seriesId, "other/x.jpg")), /Ongeldige foto/);
  act(s, (tx) => e.setPhoto(tx, seriesId, null));

  act(s, (tx) => e.updateSeries(tx, seriesId, { published: true }));
  assert.equal(sv(s, seriesId).published, true);

  const p = view.players[0];
  assert.ok(e.search(s, p.name.split(" ")[0].toLowerCase()).players.some((x) => x.id === p.id));
  assert.ok(e.search(s, "1").matches.some((m) => m.number === 1));
  assert.equal(e.search(s, "1").players.length, 0);
});

test("series and players by hand", () => {
  const s = e.emptyState({ date_from: "2027-02-01" });
  const ser = act(s, (tx) => e.addSeries(tx, { name: "Dames", gender: "D" }));
  const p = act(s, (tx) => e.addPlayer(tx, ser.id, { last_name: "Peeters", first_name: "An", ranking: "C2" }));
  act(s, (tx) => e.addPlayer(tx, ser.id, { last_name: "Maes" }));
  act(s, (tx) => e.removePlayer(tx, p.id));
  assert.equal(sv(s, ser.id).players.length, 1);
  act(s, (tx) => e.deleteSeries(tx, ser.id));
  assert.equal(s.series.length + s.entries.length, 0);
});

test("knockout made on a laptop (offline) has the same match ids as on the server", () => {
  const { s, seriesId } = setup(9);
  act(s, (tx) => e.drawSeries(tx, seriesId, 3));
  const server = structuredClone(s);
  const laptop = structuredClone(s);
  // The laptop plays all group matches and the first knockout match; the server gets the same actions later.
  const done: { id: string; version: number }[] = [];
  for (const m of laptop.matches.filter((x) => x.group_id)) { done.push({ id: m.id, version: m.version }); play(laptop, m); }
  const first = laptop.matches.find((m) => m.round && m.status === "ready")!;
  done.push({ id: first.id, version: first.version });
  play(laptop, first);
  for (const m of done) play(server, m);
  const ko = (st: e.State) => st.matches.filter((m) => m.round).map((m) => `${m.id}|${m.status}|${m.winner_id}`).sort();
  assert.deepEqual(ko(server), ko(laptop));
  assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(e.stableId("a"), e.stableId("b"));
});

test("knockout: the next round goes to a table only when the whole round is played", () => {
  const { s, seriesId } = setup(8);
  const later = new Date("2030-01-01T12:00:00Z");
  act(s, (tx) => e.updateSeries(tx, seriesId, { format: "knockout" }));
  act(s, (tx) => e.updateTournament(tx, { tables: 8, third_place: true }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  const qf = () => s.matches.filter((m) => m.series_id === seriesId && m.round === 8).sort((a, b) => a.position! - b.position!);
  play(s, qf()[0]);
  play(s, qf()[1]);
  const semi = s.matches.find((m) => m.series_id === seriesId && m.round === 4 && m.status === "ready")!;
  assert.ok(semi);
  assert.match(e.playQueue(s, later).find((m) => m.id === semi.id)!.wait ?? "", /Kwartfinales/);
  const called = act(s, (tx) => e.fillTables(tx, later));
  assert.ok(!called.some((c) => c.id === semi.id));
  assert.ok(called.length >= 2);
  for (const m of qf().filter((x) => x.status !== "done")) play(s, m);
  assert.equal(e.playQueue(s, later).find((m) => m.id === semi.id)!.wait, null);
});

test("final places: losers of a round share a place, then the groups", () => {
  const { s, seriesId } = setup(10);
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  assert.equal(e.finalPlaces(s, seriesId).size, 0);
  playAll(s, seriesId);
  // 3 groups (4, 3, 3), 6 players go on, 2 of them with a bye in the first round.
  assert.deepEqual([...e.finalPlaces(s, seriesId).values()].sort((a, b) => a - b), [1, 2, 3, 3, 5, 5, 7, 7, 7, 10]);
});

test("handicap series: points on the board, checked in the result, not in the CSV", () => {
  const { s, seriesId } = setup(3);
  act(s, (tx) => e.updateSeries(tx, seriesId, { handicap: true }));
  act(s, (tx) => e.drawSeries(tx, seriesId, 1));
  const m = sv(s, seriesId).groups[0].matches.find((x) => x.player1!.ranking !== x.player2!.ranking)!;
  const start = m.handicap!;
  assert.equal(Math.min(...start), 0);
  assert.equal(Math.max(...start), 1); // C0-C2-C4: one point
  const loserAtZero: [number, number][] = Array.from({ length: 3 }, () => (start[0] ? [0, 11] : [11, 0]));
  assert.throws(() => act(s, (tx) => e.recordResult(tx, m.id, { sets: loserAtZero }, m.version)), /handicap/);
  playAll(s, seriesId);
  assert.equal(e.resultsCsv(s), "");
  assert.throws(() => act(s, (tx) => e.updateSeries(tx, seriesId, { handicap: false })), /geloot/);
});

test("rankings of a series from its name", () => {
  for (const [name, want] of [["Heren C", "C"], ["Reeks D/E", "D,E"], ["E-NG", "E,NG"], ["C6-reeks", "C"], ["Dames B2", "B"], ["Dubbel C", ""], ["Jeugd -12", ""], ["Dagtornooi", ""], ["Reeks NC", "NG"]]) {
    assert.equal(e.rankingsInName(name).join(","), want, name);
  }
});

const pair = (n: number, r1: string, r2: string, club2 = "TTC Een") => [
  { last_name: `A${n}`, first_name: "Jan", ranking: r1, member_id: `10${n}`, club_name: "TTC Een" },
  { last_name: `B${n}`, first_name: "Piet", ranking: r2, member_id: `20${n}`, club_name: club2 },
] as const;

test("doubles: a pair is one entry with two names, drawn by both rankings together", () => {
  const s = e.emptyState();
  const ser = act(s, (tx) => e.addSeries(tx, { name: "Dubbel C/D" }));
  assert.ok(ser.doubles);
  assert.deepEqual(ser.rankings, []);
  // B6 + E6 gives 6 + 1 points to an unranked player, C0 + C2 gives 6 + 6: the second pair is the strongest.
  for (const p of [pair(1, "B6", "E6"), pair(2, "C0", "C2", "TTC Twee"), pair(3, "D0", "D0")]) act(s, (tx) => e.addPlayer(tx, ser.id, ...p));
  const view = sv(s, ser.id);
  assert.deepEqual(view.players.map((p) => p.name), ["A2 Jan / B2 Piet", "A1 Jan / B1 Piet", "A3 Jan / B3 Piet"]);
  assert.deepEqual([view.players[0].ranking, view.players[0].club, view.players[0].member_id, view.players[1].club], ["C0 / C2", "TTC Een / TTC Twee", "102 / 202", "TTC Een"]);
  // Somebody without a partner keeps the draw closed until there is one.
  const alone = act(s, (tx) => e.addPlayer(tx, ser.id, { last_name: "Alleen", ranking: "E0" }));
  assert.throws(() => act(s, (tx) => e.drawSeries(tx, ser.id, 1)), /Nog zonder partner: Alleen/);
  const other = act(s, (tx) => e.addPlayer(tx, ser.id, { last_name: "Zoekt", ranking: "D6" }));
  act(s, (tx) => e.makePair(tx, alone.id, other.id));
  assert.equal(s.entries.length, 4);
  assert.equal(e.entryName(alone), "Alleen / Zoekt");
  act(s, (tx) => e.splitPair(tx, alone.id));
  assert.deepEqual(s.entries.filter((p) => !p.partner).map(e.entryName), ["Alleen", "Zoekt"]);
  act(s, (tx) => e.makePair(tx, alone.id, s.entries.find((p) => p.last_name === "Zoekt")!.id));
  assert.throws(() => act(s, (tx) => e.updateSeries(tx, ser.id, { doubles: false })), /Splits/);
  assert.throws(() => act(s, (tx) => e.updateSeries(tx, ser.id, { handicap: true })), /Handicap/);

  act(s, (tx) => e.updateSeries(tx, ser.id, { group_size: 4, qualifiers: 0 }));
  act(s, (tx) => e.drawSeries(tx, ser.id, 1));
  assert.equal(e.groupMembers(s, s.groups[0].id)[0].last_name, "A2");
  playAll(s, ser.id);
  assert.equal(e.resultsCsv(s), ""); // doubles do not count for the ranking of one player
});

test("doubles: nobody plays at two tables, also not the second player of a pair", () => {
  const s = e.emptyState({ tables: 4 });
  const singles = act(s, (tx) => e.addSeries(tx, { name: "Heren C" }));
  const doubles = act(s, (tx) => e.addSeries(tx, { name: "Dubbel" }));
  for (const n of [1, 2]) act(s, (tx) => e.addPlayer(tx, doubles.id, ...pair(n, "C0", "C2")));
  for (const n of [1, 9]) act(s, (tx) => e.addPlayer(tx, singles.id, pair(n, "C0", "C2")[1]));
  for (const x of [singles, doubles]) act(s, (tx) => e.updateSeries(tx, x.id, { start_time: null, umpire_mode: "none" }));
  for (const x of [singles, doubles]) act(s, (tx) => e.drawSeries(tx, x.id, 1));
  const of = (id: string) => s.matches.find((m) => m.series_id === id)!;
  act(s, (tx) => e.callMatch(tx, of(singles.id).id, 1));
  assert.deepEqual(e.playQueue(s)[0].blocked.length, 1);
  assert.throws(() => act(s, (tx) => e.callMatch(tx, of(doubles.id).id, 2)), /Piet B1 speelt nog/);
  // Found by the name of either player, one card per person with both series.
  const found = e.search(s, "b1");
  assert.deepEqual(found.people.map((p) => [p.name, p.series.length]), [["B1 Piet", 2]]);
  assert.ok(found.players.some((p) => p.name === "A1 Jan / B1 Piet"));
  assert.equal(e.peopleEntryIds(s, [found.people[0].key]).length, 2);
});

test("doubles from VTTL: pairs made here stay together after a new import", () => {
  const { s, seriesId } = setup(4);
  act(s, (tx) => e.updateSeries(tx, seriesId, { doubles: true }));
  const [a, b, c, d] = s.entries.map((x) => x.id);
  act(s, (tx) => { e.makePair(tx, a, b); e.makePair(tx, c, d); });
  const f = fixture(4);
  f.series[0].players[1].ranking = "B6";
  act(s, (tx) => e.importTabt(tx, f));
  assert.equal(s.entries.length, 2);
  assert.equal(s.entries[0].partner!.ranking, "B6");
  // VTTL drops the first player of pair 1: the second one stays, without a partner.
  f.series[0].players.shift();
  act(s, (tx) => e.importTabt(tx, f));
  assert.deepEqual(s.entries.map((x) => [x.last_name, !!x.partner]), [["NAAM1", false], ["NAAM2", true]]);
});
