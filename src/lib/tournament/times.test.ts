import { test } from "node:test";
import assert from "node:assert/strict";
import { brusselsIso, matchTimes, parsePastedTimes } from "./times.ts";
import * as e from "./engine.ts";

const PAGE = `B Tornooi Sint Truiden -- Reeksen

Datum\tAanvangsuur\tReeks\tAantal
Inschrijvingen\tActies
19/12/2026\t10:00\tNG-E0\t18\t    
19/12/2026\t14:30\tNG-E4\t12\t    
20/12/2026\t10:00\tNG\t9\t    
20/12/2026\t10:00\tB\t19\t    
20/12/2026\t00:00\tC\t40\t    
20/12/2026\t14:30\tB Special\t0\t    
Aantal=6`;
const series = ["NG-E0", "NG-E4", "NG", "B", "C", "B Special"].map((name) => ({ id: name, name }));

test("Belgian time in winter, in summer and around the change of the clock", () => {
  assert.equal(brusselsIso("2026-12-19T10:00"), "2026-12-19T09:00:00.000Z");
  assert.equal(brusselsIso("2026-08-22T09:30"), "2026-08-22T07:30:00.000Z");
  assert.equal(brusselsIso("2026-10-25T09:00"), "2026-10-25T08:00:00.000Z");
  assert.equal(brusselsIso("2027-03-28T01:30"), "2027-03-28T00:30:00.000Z");
  assert.equal(brusselsIso("2026-02-31T10:00"), null);
  assert.equal(brusselsIso(""), null);
});

test("the pasted VTTL table gives a start per series", () => {
  const want = { "NG-E0": "2026-12-19T09:00:00.000Z", "NG-E4": "2026-12-19T13:30:00.000Z", NG: "2026-12-20T09:00:00.000Z",
    B: "2026-12-20T09:00:00.000Z", "B Special": "2026-12-20T13:30:00.000Z" };
  assert.deepEqual(Object.fromEntries(matchTimes(parsePastedTimes(PAGE), series)), want);
  // A phone may put every cell on its own line, or drop the tabs.
  assert.deepEqual(Object.fromEntries(matchTimes(parsePastedTimes(PAGE.replaceAll("\t", "\n")), series)), want);
  assert.deepEqual(Object.fromEntries(matchTimes(parsePastedTimes(PAGE.replaceAll("\t", " ")), series)), want);
});

test("no guessing: a longer name or a double name is left out", () => {
  const rows = parsePastedTimes("20/12/2026 14:30 B Special 0");
  assert.equal(matchTimes(rows, [{ id: "1", name: "B" }]).size, 0);
  assert.equal(matchTimes(rows, [{ id: "1", name: "B Special" }, { id: "2", name: "b special" }]).size, 0);
  assert.equal(parsePastedTimes("zomaar tekst").length, 0);
});

test("the start times land in the tournament, and reading in again keeps them", () => {
  const s = e.emptyState();
  const tabt = { tabt_id: 7027, season: 27, name: "B Tornooi", date_from: "2026-12-19", date_to: "2026-12-20", venue: null,
    series: series.map((x, i) => ({ tabt_id: i + 1, name: x.name, gender: "H", players: [] })) };
  e.importTabt(new e.Tx(s), tabt);
  assert.equal(s.series[0].start_time, "2026-12-19T08:00:00.000Z"); // 09:00 until the times are known
  assert.deepEqual(e.setStartTimes(new e.Tx(s), PAGE), { set: 5, left: 1 });
  e.importTabt(new e.Tx(s), tabt);
  assert.equal(s.series.find((x) => x.name === "NG-E4")!.start_time, "2026-12-19T13:30:00.000Z");
  assert.throws(() => e.setStartTimes(new e.Tx(s), "niets"), /Geen uren gevonden/);
});
