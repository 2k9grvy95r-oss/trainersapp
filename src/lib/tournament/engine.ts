// Tournament program: all rules on a tournament in memory.
// Ported from the laptop program (tornooiprogramma, src/service.js). The app loads the whole tournament
// (public.tournament_state), an action changes the state through a Tx that records every changed row,
// and the changes are saved in one go with public.tournament_apply (guarded by the revision number).
// Pure TypeScript, no database or React: runs on the server, in the browser (offline) and in tests.

import { byStrength, rankingValue } from "./ranking.ts";
import { handicapStart, pairStrength } from "./handicap.ts";
import { drawGroups, roundRobinOrder, standings, type StandingRow } from "./groups.ts";
import { brusselsIso, matchTimes, parsePastedTimes } from "./times.ts";
import { seededSlots, separateClubs, slotsFromGroups, knockoutMatches, nextMatch, roundName } from "./knockout.ts";

// ---------- rows (as in the database) ----------

export type Tournament = {
  id: string; org_type: string; org_id: string; club_id: string | null; tabt_id: number | null; season: number | null; name: string;
  date_from: string | null; date_to: string | null; venue: string | null; tables: number;
  auto_tables: boolean; rest_minutes: number; third_place: boolean; officials: string[]; notify_players: boolean;
  print_per_page: number; print_order: "tafel" | "reeks"; public_token: string; revision: number;
  imported_at: string | null;
};
export type Series = {
  id: string; tournament_id: string; tabt_id: number | null; name: string; gender: string; category: string;
  start_time: string | null; table_from: number | null; table_to: number | null; format: "groups" | "knockout";
  group_size: number; qualifiers: number; best_of: number; draw_seed: number | null;
  stage: "registration" | "groups" | "knockout" | "done"; umpire_mode: "players" | "officials" | "none";
  published: boolean; closed_at: string | null; photo_path: string | null; sort: number;
  /** Points at the start of each set, by the official handicap table. */
  handicap: boolean;
  /** Letters of the rankings this series is for (E.10): empty = for everybody. */
  rankings: string[];
  /** Pairs: one entry is two players. */
  doubles: boolean;
};
/** The second player of a pair. */
export type Partner = Pick<Entry, "member_id" | "first_name" | "last_name" | "ranking" | "club_code" | "club_name">;
export type Entry = {
  id: string; tournament_id: string; series_id: string; member_id: string | null; first_name: string | null;
  last_name: string | null; ranking: string | null; club_code: string | null; club_name: string | null;
  absent: boolean; absent_reason: string | null; added_by_hand: boolean;
  partner: Partner | null;
};
export type Group = { id: string; tournament_id: string; series_id: string; number: number; table_no: number | null };
export type GroupEntry = { id: string; tournament_id: string; group_id: string; entry_id: string; position: number };
export type Match = {
  id: string; tournament_id: string; series_id: string; group_id: string | null; round: number | null;
  position: number | null; number: number; player1_id: string | null; player2_id: string | null;
  table_no: number | null; status: "waiting" | "ready" | "playing" | "done"; sets: [number, number][];
  winner_id: string | null; walkover: number; wo_reason: string | null; umpire_entry_id: string | null;
  umpire_name: string | null; umpire_manual: boolean; called_at: string | null; finished_at: string | null; version: number;
};
export type State = {
  tournament: Tournament; series: Series[]; entries: Entry[]; groups: Group[]; group_entries: GroupEntry[]; matches: Match[];
};

type TableName = "tournament" | "tournament_series" | "tournament_entry" | "tournament_group" | "tournament_group_entry" | "tournament_match";
export type Change = { t: TableName; op: "upsert" | "delete"; row: Record<string, unknown> };

export class TournamentError extends Error {
  status: number;
  data?: Record<string, unknown>;
  constructor(message: string, status = 400, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data; // e.g. { conflict: matchView } when another result is already saved
  }
}

const uuid = () => crypto.randomUUID();

/** One action on the state: changes the rows in place and records what to save. */
export class Tx {
  s: State;
  changes = new Map<string, Change>();
  logs: string[] = [];
  now: Date;
  constructor(state: State, now = new Date()) {
    this.s = state;
    this.now = now;
  }
  iso() { return this.now.toISOString(); }
  private key(t: TableName, id: string) { return `${t}:${id}`; }
  touch(t: TableName, row: { id: string }) {
    this.changes.set(this.key(t, row.id), { t, op: "upsert", row: row as unknown as Record<string, unknown> });
  }
  insert<T extends { id: string }>(t: TableName, list: T[], row: T): T {
    list.push(row);
    this.touch(t, row);
    return row;
  }
  remove<T extends { id: string }>(t: TableName, list: T[], pred: (r: T) => boolean) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (pred(list[i])) {
        this.changes.set(this.key(t, list[i].id), { t, op: "delete", row: { id: list[i].id } });
        list.splice(i, 1);
      }
    }
  }
  log(what: string) { this.logs.push(what); }
  /** The changes to send to public.tournament_apply. Deletes of children first, then upserts in table order. */
  list(): Change[] {
    const order: TableName[] = ["tournament", "tournament_series", "tournament_entry", "tournament_group", "tournament_group_entry", "tournament_match"];
    const all = [...this.changes.values()];
    return [
      ...all.filter((c) => c.op === "delete").sort((a, b) => order.indexOf(b.t) - order.indexOf(a.t)),
      ...all.filter((c) => c.op === "upsert").sort((a, b) => order.indexOf(a.t) - order.indexOf(b.t)),
    ];
  }
}

// ---------- small helpers ----------

const must = <T>(row: T | undefined, what = "Niet gevonden"): T => {
  if (!row) throw new TournamentError(what, 404);
  return row;
};
const series = (s: State, id: string) => must(s.series.find((x) => x.id === id), "Reeks niet gevonden");
const entry = (s: State, id: string | null) => (id ? s.entries.find((x) => x.id === id) : undefined);
const match = (s: State, id: string) => must(s.matches.find((x) => x.id === id), "Wedstrijd niet gevonden");
const seriesMatches = (s: State, sid: string) => s.matches.filter((m) => m.series_id === sid).sort((a, b) => a.number - b.number);
const seriesGroups = (s: State, sid: string) => s.groups.filter((g) => g.series_id === sid).sort((a, b) => a.number - b.number);
/** The people of an entry, each as an entry of their own: one, or two for a pair. */
export const persons = (p: Entry): Entry[] => (p.partner ? [{ ...p, partner: null }, { ...p, ...p.partner, partner: null }] : [p]);
export const entryName = (p: Entry | undefined | null): string | null =>
  p ? persons(p).map((x) => `${x.last_name ?? ""} ${x.first_name ?? ""}`.trim()).join(" / ") : null;
/** The same person in several series: by member number, or (live page, without numbers) by name and club. */
export const personKey = (p: Entry) => p.member_id || `${entryName(p)?.toLowerCase()}|${(p.club_name ?? "").toLowerCase()}`;
/** Everybody who is busy when this entry plays. */
const keysOf = (p: Entry) => persons(p).map(personKey);

/** Place in the draw: the ranking, or for a pair both rankings together. Lower = stronger. */
const strengthOf = (p: Entry, ser: Series) =>
  p.partner ? pairStrength(p.ranking, p.partner.ranking, ser.gender === "D") : rankingValue(p.ranking);
/** The club to keep apart in the draw: a pair of two clubs has none. */
const clubOf = (p: Entry) => (!p.partner || p.partner.club_code === p.club_code ? p.club_code : null);

/** Players of a group in draw order. */
export function groupMembers(s: State, groupId: string): (Entry & { position: number })[] {
  return s.group_entries.filter((x) => x.group_id === groupId).sort((a, b) => a.position - b.position)
    .map((x) => ({ ...must(entry(s, x.entry_id)), position: x.position }));
}

export function groupStandings(s: State, groupId: string): (StandingRow & { player: Entry & { position: number } })[] {
  const members = groupMembers(s, groupId);
  const ser = series(s, must(s.groups.find((g) => g.id === groupId)).series_id);
  const done = s.matches.filter((m) => m.group_id === groupId && m.status === "done");
  const byId = new Map(members.map((p) => [p.id, p]));
  const strength = new Map(members.map((p) => [p.id, strengthOf(p, ser)]));
  return standings(members.map((p) => p.id), done, { strength }).map((r) => ({ ...r, player: byId.get(r.player_id)! }));
}

/**
 * A UUID made from a text: the same text gives the same id. Knockout matches are made during the tournament
 * (when the last group match is entered), possibly offline on a laptop; with the same id there and on the
 * server, results entered on the laptop for those matches find their match after sending.
 */
export function stableId(text: string): string {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k] ^ (c + k * 131), 0x01000193 + k * 2) >>> 0;
  }
  for (let k = 0; k < 4; k++) {
    h[k] ^= h[k] >>> 16;
    h[k] = Math.imul(h[k], 0x85ebca6b + k) >>> 0;
    h[k] ^= h[k] >>> 13;
    h[k] = Math.imul(h[k], 0xc2b2ae35) >>> 0;
    h[k] ^= h[k] >>> 16;
  }
  const x = h.map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-8${x.slice(13, 16)}-${((parseInt(x[16], 16) & 3) | 8).toString(16)}${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

function newMatch(tx: Tx, m: Partial<Match> & { series_id: string; number: number }): Match {
  return tx.insert("tournament_match", tx.s.matches, {
    id: m.group_id ? uuid() : stableId(`ko:${m.series_id}:${m.round}:${m.position}`), tournament_id: tx.s.tournament.id, group_id: null, round: null, position: null,
    player1_id: null, player2_id: null, table_no: null, status: "waiting", sets: [], winner_id: null, walkover: 0,
    wo_reason: null, umpire_entry_id: null, umpire_name: null, umpire_manual: false, called_at: null, finished_at: null,
    version: 1, ...m,
  });
}

// ---------- import from VTTL (TabT) ----------

export type TabtTournament = {
  tabt_id: number; season: number | null; name: string; date_from: string | null; date_to: string | null; venue: string | null;
  series: { tabt_id: number; name: string; gender: string; players: { member_id: string; first_name: string; last_name: string; ranking: string; club_code: string; club_name: string }[] }[];
};

/**
 * Bring the series and players up to date with VTTL. Players VTTL no longer lists are removed,
 * but only from series that are not drawn yet and only if they were not added by hand.
 */
export function importTabt(tx: Tx, t: TabtTournament) {
  const s = tx.s;
  Object.assign(s.tournament, { tabt_id: t.tabt_id, season: t.season, name: t.name, date_from: t.date_from, date_to: t.date_to, venue: t.venue, imported_at: tx.iso() });
  tx.touch("tournament", s.tournament);
  const summary = { series: 0, added: 0, updated: 0, removed: 0 };
  t.series.forEach((ts, i) => {
    let ser = s.series.find((x) => x.tabt_id === ts.tabt_id);
    if (!ser) {
      ser = tx.insert("tournament_series", s.series, {
        id: uuid(), tournament_id: s.tournament.id, tabt_id: ts.tabt_id, name: ts.name, gender: ts.gender || "H", category: "SEN",
        start_time: t.date_from ? brusselsIso(`${t.date_from}T09:00`) : null, table_from: null, table_to: null,
        format: "groups", group_size: 3, qualifiers: 2, best_of: 5, draw_seed: null, stage: "registration", umpire_mode: "players",
        published: false, closed_at: null, photo_path: null, sort: i, handicap: false, rankings: [], doubles: false,
      });
    } else if (ser.name !== ts.name) {
      ser.name = ts.name;
      tx.touch("tournament_series", ser);
    }
    summary.series++;
    const seen = new Set<string>();
    for (const p of ts.players) {
      seen.add(p.member_id);
      const ex = s.entries.find((e) => e.series_id === ser!.id && persons(e).some((x) => x.member_id === p.member_id));
      if (ex) {
        const now = { first_name: p.first_name, last_name: p.last_name, ranking: p.ranking, club_code: p.club_code, club_name: p.club_name };
        if (ex.member_id === p.member_id) Object.assign(ex, now);
        else ex.partner = { member_id: p.member_id, ...now };
        tx.touch("tournament_entry", ex);
        summary.updated++;
      } else {
        tx.insert("tournament_entry", s.entries, {
          id: uuid(), tournament_id: s.tournament.id, series_id: ser.id, member_id: p.member_id, first_name: p.first_name,
          last_name: p.last_name, ranking: p.ranking, club_code: p.club_code, club_name: p.club_name, absent: false,
          absent_reason: null, added_by_hand: false, partner: null,
        });
        summary.added++;
      }
    }
    if (ser.stage === "registration") {
      const before = s.entries.length;
      // A pair of which VTTL lists only one player: that one stays, without a partner.
      for (const e of s.entries.filter((x) => x.series_id === ser!.id && x.partner && !x.added_by_hand)) {
        const left = persons(e).filter((x) => !x.member_id || seen.has(x.member_id));
        if (left.length === 1) {
          Object.assign(e, left[0]);
          tx.touch("tournament_entry", e);
        }
      }
      tx.remove("tournament_entry", s.entries, (e) => e.series_id === ser!.id && !e.added_by_hand && !!e.member_id && !seen.has(e.member_id));
      summary.removed += before - s.entries.length;
    }
  });
  tx.log(`VTTL-import ${t.name}: ${summary.added} nieuw, ${summary.removed} weg`);
  return summary;
}

// ---------- settings and players ----------

const SERIES_FIELDS = ["name", "gender", "category", "start_time", "table_from", "table_to", "format", "group_size", "qualifiers", "best_of", "umpire_mode", "published", "sort", "handicap", "rankings", "doubles"] as const;
type SeriesField = (typeof SERIES_FIELDS)[number];

export function updateSeries(tx: Tx, id: string, fields: Partial<Record<SeriesField, unknown>>) {
  const ser = series(tx.s, id);
  const keys = (Object.keys(fields) as SeriesField[]).filter((k) => SERIES_FIELDS.includes(k));
  const locked = ["format", "group_size", "qualifiers", "best_of", "handicap", "doubles"];
  if (ser.stage !== "registration" && keys.some((k) => locked.includes(k) && fields[k] != ser[k])) {
    throw new TournamentError("De reeks is al geloot. Maak de loting eerst ongedaan om dit te wijzigen.");
  }
  if (fields.category !== undefined && fields.category !== "SEN" && !/^(benjamin|preminiem|miniem|cadet|junior|u19|v\d\d)$/.test(String(fields.category)) && ser.tabt_id === null) throw new TournamentError("Onbekende leeftijdscategorie");
  if (fields.format && !["groups", "knockout"].includes(String(fields.format))) throw new TournamentError("Onbekend formaat");
  if (fields.doubles === false && tx.s.entries.some((x) => x.series_id === id && x.partner)) {
    throw new TournamentError("Er staan al dubbels in deze reeks. Splits ze eerst.");
  }
  // The handicap table is for two players, not for pairs.
  if ((fields.doubles ?? ser.doubles) && (fields.handicap ?? ser.handicap)) throw new TournamentError("Handicap kan niet in een dubbelreeks");
  if (fields.best_of && ![3, 5, 7].includes(Number(fields.best_of))) throw new TournamentError("Kies 3, 5 of 7 sets");
  if (fields.umpire_mode !== undefined && !["players", "officials", "none"].includes(String(fields.umpire_mode))) throw new TournamentError("Onbekende keuze voor de scheidsrechters");
  const modeChanged = fields.umpire_mode !== undefined && fields.umpire_mode !== ser.umpire_mode;
  for (const k of keys) {
    const v = fields[k] === "" ? null : fields[k];
    (ser as Record<string, unknown>)[k] = ["table_from", "table_to", "group_size", "qualifiers", "best_of", "sort"].includes(k) && v !== null ? Number(v) : v;
  }
  tx.touch("tournament_series", ser);
  if (modeChanged) assignUmpires(tx, id, true);
  if (fields.published !== undefined) tx.log(`${ser.name} ${fields.published ? "gepubliceerd" : "niet meer publiek"}`);
  else tx.log(`Reeks ${ser.name} aangepast`);
  return ser;
}

/** Day and start time of the series, from the table on the VTTL site that the organiser pasted. */
export function setStartTimes(tx: Tx, pasted: string) {
  const starts = matchTimes(parsePastedTimes(pasted), tx.s.series);
  if (!starts.size) throw new TournamentError("Geen uren gevonden voor de reeksen van dit tornooi. Kopieer de hele tabel met datum, aanvangsuur en reeks.");
  for (const ser of tx.s.series) {
    const start = starts.get(ser.id);
    if (!start) continue;
    ser.start_time = start;
    tx.touch("tournament_series", ser);
  }
  tx.log(`Starturen van ${starts.size} reeksen overgenomen van VTTL`);
  return { set: starts.size, left: tx.s.series.length - starts.size };
}

export function updateTournament(tx: Tx, fields: Partial<Pick<Tournament, "tables" | "auto_tables" | "rest_minutes" | "third_place" | "notify_players" | "print_per_page" | "print_order" | "name" | "venue">> & { officials?: string | string[] }) {
  const t = tx.s.tournament;
  if (fields.tables !== undefined) {
    const n = Number(fields.tables);
    if (!Number.isInteger(n) || n < 1 || n > 200) throw new TournamentError("Aantal tafels moet tussen 1 en 200 liggen");
    t.tables = n;
  }
  if (fields.auto_tables !== undefined) {
    t.auto_tables = !!fields.auto_tables;
    tx.log(`Tafels automatisch vullen ${t.auto_tables ? "aan" : "uit"}`);
  }
  if (fields.rest_minutes !== undefined) {
    const n = Number(fields.rest_minutes);
    if (!Number.isInteger(n) || n < 0 || n > 60) throw new TournamentError("Rusttijd moet tussen 0 en 60 minuten liggen");
    t.rest_minutes = n;
  }
  if (fields.third_place !== undefined) {
    t.third_place = !!fields.third_place;
    tx.log(`Kleine finale ${t.third_place ? "wel" : "niet"} spelen`);
  }
  if (fields.notify_players !== undefined && !!fields.notify_players !== !!t.notify_players) {
    t.notify_players = !!fields.notify_players;
    tx.log(`Berichten naar spelers en scheidsen ${t.notify_players ? "aan" : "uit"}`);
  }
  if (fields.officials !== undefined) {
    const list = Array.isArray(fields.officials) ? fields.officials : String(fields.officials).split(/[\n,;]/);
    t.officials = list.map((x) => x.trim()).filter(Boolean);
    tx.log(`Officials: ${t.officials.join(", ") || "geen"}`);
  }
  if (fields.print_per_page !== undefined) {
    const n = Number(fields.print_per_page);
    if (![4, 6, 8].includes(n)) throw new TournamentError("Kies 4, 6 of 8 briefjes per A4");
    t.print_per_page = n;
  }
  if (fields.print_order !== undefined) {
    if (!["tafel", "reeks"].includes(fields.print_order)) throw new TournamentError("Kies per tafel of per reeks");
    t.print_order = fields.print_order;
  }
  if (fields.name !== undefined) t.name = String(fields.name).trim() || t.name;
  if (fields.venue !== undefined) t.venue = String(fields.venue).trim() || null;
  tx.touch("tournament", t);
  return t;
}

type NewPlayer = { last_name: string; first_name?: string; ranking?: string; member_id?: string; club_code?: string; club_name?: string };
export function addPlayer(tx: Tx, seriesId: string, p: NewPlayer, partner?: NewPlayer) {
  const ser = series(tx.s, seriesId);
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot");
  if (!p.last_name?.trim()) throw new TournamentError("Naam ontbreekt");
  const second = ser.doubles && partner?.last_name?.trim() ? partner : null;
  const e = tx.insert("tournament_entry", tx.s.entries, {
    id: uuid(), tournament_id: tx.s.tournament.id, series_id: seriesId, member_id: p.member_id || null, first_name: p.first_name ?? "",
    last_name: p.last_name.trim(), ranking: p.ranking || "NG", club_code: p.club_code ?? "", club_name: p.club_name ?? "",
    absent: false, absent_reason: null, added_by_hand: true,
    partner: second && {
      member_id: second.member_id || null, first_name: second.first_name ?? "", last_name: second.last_name.trim(),
      ranking: second.ranking || "NG", club_code: second.club_code ?? "", club_name: second.club_name || (p.club_name ?? ""),
    },
  });
  tx.log(`${second ? `Dubbel ${entryName(e)}` : `Speler ${e.last_name}`} toegevoegd aan ${ser.name}`);
  return e;
}

/** Make a pair of two players that are in a doubles series without a partner. */
export function makePair(tx: Tx, entryId: string, otherId: string) {
  const s = tx.s;
  const [a, b] = [must(entry(s, entryId)), must(entry(s, otherId))];
  const ser = series(s, a.series_id);
  if (!ser.doubles || a.id === b.id || a.series_id !== b.series_id || a.partner || b.partner) throw new TournamentError("Kies twee spelers zonder partner uit deze reeks");
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot");
  a.partner = { member_id: b.member_id, first_name: b.first_name, last_name: b.last_name, ranking: b.ranking, club_code: b.club_code, club_name: b.club_name };
  tx.touch("tournament_entry", a);
  tx.remove("tournament_entry", s.entries, (e) => e.id === b.id);
  tx.log(`${ser.name}: dubbel ${entryName(a)}`);
}

/** Two players again, both without a partner. */
export function splitPair(tx: Tx, entryId: string) {
  const s = tx.s;
  const a = must(entry(s, entryId));
  const ser = series(s, a.series_id);
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot");
  if (!a.partner) return;
  const [first, second] = persons(a);
  tx.log(`${ser.name}: dubbel ${entryName(a)} gesplitst`);
  Object.assign(a, first);
  tx.touch("tournament_entry", a);
  tx.insert("tournament_entry", s.entries, { ...second, id: uuid() });
}

const DOUBLES = /dubbel|double/i;
/** The rankings a series is for, read from its name: "Heren C", "Reeks D/E", "E-NG". Doubles are for everybody. */
export function rankingsInName(name: string): string[] {
  if (DOUBLES.test(name)) return [];
  const found = [...name.toUpperCase().matchAll(/(?<![A-Z0-9])(NG|NC|[A-E])(?:[0246])?(?![A-Z0-9])/g)].map((m) => (m[1] === "NC" ? "NG" : m[1]));
  return RANKING_LETTERS.filter((l) => found.includes(l));
}
export const RANKING_LETTERS = ["A", "B", "C", "D", "E", "NG"];

/** A series added by hand (a tournament that is not on the VTTL site, or an extra series). */
export function addSeries(tx: Tx, input: { name: string; gender?: string; category?: string }) {
  const name = String(input.name ?? "").trim();
  if (!name) throw new TournamentError("Naam van de reeks ontbreekt");
  const s = tx.s;
  const ser = tx.insert("tournament_series", s.series, {
    id: uuid(), tournament_id: s.tournament.id, tabt_id: null, name, gender: input.gender === "D" ? "D" : "H", category: input.category || "SEN",
    start_time: s.tournament.date_from ? brusselsIso(`${s.tournament.date_from}T09:00`) : null, table_from: null, table_to: null,
    format: "groups", group_size: 3, qualifiers: 2, best_of: 5, draw_seed: null, stage: "registration", umpire_mode: "players",
    published: false, closed_at: null, photo_path: null, sort: Math.max(-1, ...s.series.map((x) => x.sort)) + 1,
    handicap: false, rankings: rankingsInName(name), doubles: DOUBLES.test(name),
  });
  tx.log(`Reeks ${name} toegevoegd`);
  return ser;
}

/** Remove a series that is not drawn yet, with its players. */
export function deleteSeries(tx: Tx, seriesId: string) {
  const ser = series(tx.s, seriesId);
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot. Maak de loting eerst ongedaan.");
  tx.remove("tournament_entry", tx.s.entries, (e) => e.series_id === seriesId);
  tx.remove("tournament_series", tx.s.series, (x) => x.id === seriesId);
  tx.log(`Reeks ${ser.name} verwijderd`);
}

/** Remove a player that was added by hand, while the series is not drawn. */
export function removePlayer(tx: Tx, entryId: string) {
  const p = must(entry(tx.s, entryId));
  const ser = series(tx.s, p.series_id);
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot");
  if (!p.added_by_hand) throw new TournamentError("Deze speler komt van VTTL: zet hem op afwezig");
  tx.remove("tournament_entry", tx.s.entries, (e) => e.id === entryId);
  tx.log(`Speler ${p.last_name} verwijderd uit ${ser.name}`);
}

export function setAbsent(tx: Tx, entryId: string, absent: boolean) {
  const p = must(entry(tx.s, entryId));
  const ser = series(tx.s, p.series_id);
  if (ser.stage !== "registration") throw new TournamentError("De reeks is al geloot: geef een forfait in bij de wedstrijden");
  p.absent = !!absent;
  tx.touch("tournament_entry", p);
  tx.log(`${p.last_name} ${absent ? "afwezig" : "aanwezig"}`);
}

// ---------- draw ----------

function insertKnockout(tx: Tx, seriesId: string, slots: (string | null)[], firstNumber: number) {
  let number = firstNumber;
  for (const m of knockoutMatches(slots)) {
    newMatch(tx, { series_id: seriesId, round: m.round, position: m.position, number: number++, player1_id: m.player1_id,
      player2_id: m.player2_id, status: m.player1_id && m.player2_id ? "ready" : "waiting" });
  }
  // Kleine finale for places 3 and 4, if the tournament wants one and both semi-finals have two real players.
  if (tx.s.tournament.third_place && (slots.length >= 8 || (slots.length === 4 && slots.every((x) => x !== null)))) {
    newMatch(tx, { series_id: seriesId, round: 1, position: 0, number });
  }
  // Byes in the first round: the player goes straight on.
  const first = slots.length;
  for (const m of seriesMatches(tx.s, seriesId).filter((x) => x.round === first).sort((a, b) => a.position! - b.position!)) {
    if ((m.player1_id === null) !== (m.player2_id === null)) {
      Object.assign(m, { status: "done", winner_id: m.player1_id ?? m.player2_id, walkover: 2, version: m.version + 1 });
      tx.touch("tournament_match", m);
      advance(tx, m);
    }
  }
  assignUmpires(tx, seriesId);
}

function groupMatches(tx: Tx, seriesId: string) {
  let number = 1;
  for (const g of seriesGroups(tx.s, seriesId)) {
    const members = groupMembers(tx.s, g.id);
    for (const [a, b] of roundRobinOrder(members.length)) {
      newMatch(tx, { series_id: seriesId, group_id: g.id, number: number++, player1_id: members[a - 1].id, player2_id: members[b - 1].id, status: "ready" });
    }
  }
}

export function drawSeries(tx: Tx, seriesId: string, seed?: number) {
  const s = tx.s;
  const ser = series(s, seriesId);
  if (ser.stage !== "registration") throw new TournamentError("Deze reeks is al geloot");
  const players = s.entries.filter((e) => e.series_id === seriesId && !e.absent);
  if (players.length < 2) throw new TournamentError(ser.doubles ? "Er zijn minstens 2 aanwezige dubbels nodig" : "Er zijn minstens 2 aanwezige spelers nodig");
  const alone = ser.doubles ? players.filter((p) => !p.partner) : [];
  if (alone.length) throw new TournamentError(`Nog zonder partner: ${alone.map(entryName).join(", ")}. Vorm eerst alle dubbels.`);
  // A pair counts with both rankings (D.14.3) and, with players of two clubs, has no club to keep apart.
  const drawn = players.map((p) => ({ id: p.id, ranking: p.ranking, member_id: p.member_id, club_code: clubOf(p), strength: ser.doubles ? strengthOf(p, ser) : undefined }));
  const drawSeed = seed ?? Math.floor(Math.random() * 1e9);
  ser.draw_seed = drawSeed;
  if (ser.format === "knockout") {
    ser.stage = "knockout";
    tx.touch("tournament_series", ser);
    // A-players have their own order (E.13.4), so they keep their place.
    const place = (p: (typeof drawn)[number]) => p.strength ?? (rankingValue(p.ranking) === 0 ? -1 - drawn.indexOf(p) : rankingValue(p.ranking));
    const slots = separateClubs(seededSlots([...drawn].sort(byStrength)), (p) => p.club_code, place);
    insertKnockout(tx, seriesId, slots.map((p) => p?.id ?? null), 1);
  } else {
    drawGroups(drawn, ser.group_size, drawSeed).forEach((members, gi) => {
      const g = tx.insert("tournament_group", s.groups, { id: uuid(), tournament_id: s.tournament.id, series_id: seriesId, number: gi + 1, table_no: null });
      members.forEach((p, pi) => tx.insert("tournament_group_entry", s.group_entries, { id: uuid(), tournament_id: s.tournament.id, group_id: g.id, entry_id: p.id, position: pi + 1 }));
    });
    groupMatches(tx, seriesId);
    ser.stage = "groups";
    tx.touch("tournament_series", ser);
    assignUmpires(tx, seriesId);
  }
  tx.log(`Reeks ${ser.name} geloot`);
}

/** Undo a draw, only while no match has been played or called. */
export function undoDraw(tx: Tx, seriesId: string) {
  const s = tx.s;
  const ser = series(s, seriesId);
  if (ser.closed_at) throw new TournamentError("Deze reeks is afgesloten. Heropen ze eerst.");
  if (s.matches.some((m) => m.series_id === seriesId && (m.status === "playing" || (m.status === "done" && m.walkover !== 2)))) {
    throw new TournamentError("Er zijn al wedstrijden gespeeld of opgeroepen in deze reeks");
  }
  const groupIds = new Set(seriesGroups(s, seriesId).map((g) => g.id));
  tx.remove("tournament_match", s.matches, (m) => m.series_id === seriesId);
  tx.remove("tournament_group_entry", s.group_entries, (x) => groupIds.has(x.group_id));
  tx.remove("tournament_group", s.groups, (g) => g.series_id === seriesId);
  Object.assign(ser, { stage: "registration", draw_seed: null });
  tx.touch("tournament_series", ser);
  tx.log(`Loting ${ser.name} ongedaan gemaakt`);
}

/**
 * Change the draw by hand: put a player in another group.
 * - With `withPlayerId` the two players swap places; the matches keep their number. Both groups must be untouched.
 * - Without it the player moves to the end of `toGroupId`; all group matches of the series are made and numbered
 *   again, only while no match of the series has been called or played.
 */
export function movePlayer(tx: Tx, seriesId: string, { playerId, toGroupId, withPlayerId }: { playerId: string; toGroupId?: string; withPlayerId?: string }) {
  const s = tx.s;
  const ser = series(s, seriesId);
  if (ser.stage !== "groups") throw new TournamentError("Spelers verplaatsen kan alleen zolang de poules bezig zijn");
  const groupIds = new Set(seriesGroups(s, seriesId).map((g) => g.id));
  const where = (pid: string) => s.group_entries.find((x) => x.entry_id === pid && groupIds.has(x.group_id));
  const from = where(playerId);
  if (!from) throw new TournamentError("Deze speler zit in geen poule van deze reeks");
  const started = (gids: string[]) => s.matches.some((m) => m.group_id && gids.includes(m.group_id) && (m.status === "playing" || m.status === "done"));
  const gnum = (gid: string) => s.groups.find((g) => g.id === gid)!.number;
  const pname = (pid: string) => entryName(entry(s, pid));

  if (withPlayerId) {
    const to = where(withPlayerId);
    if (!to) throw new TournamentError("De andere speler zit in geen poule van deze reeks");
    if (to.group_id === from.group_id) throw new TournamentError("Beide spelers zitten al in dezelfde poule");
    if (started([from.group_id, to.group_id])) throw new TournamentError("In een van beide poules is al een wedstrijd opgeroepen of gespeeld");
    [from.entry_id, to.entry_id] = [withPlayerId, playerId];
    tx.touch("tournament_group_entry", from);
    tx.touch("tournament_group_entry", to);
    const swap = (id: string | null) => (id === playerId ? withPlayerId : id === withPlayerId ? playerId : id);
    for (const m of s.matches.filter((x) => x.group_id === from.group_id || x.group_id === to.group_id)) {
      m.player1_id = swap(m.player1_id);
      m.player2_id = swap(m.player2_id);
      m.umpire_entry_id = swap(m.umpire_entry_id);
      m.version++;
      tx.touch("tournament_match", m);
    }
    assignUmpires(tx, seriesId, true);
    tx.log(`${ser.name}: ${pname(playerId)} (poule ${gnum(to.group_id)}) gewisseld met ${pname(withPlayerId)} (poule ${gnum(from.group_id)})`);
    return;
  }

  const target = s.groups.find((g) => g.id === toGroupId && g.series_id === seriesId);
  if (!target) throw new TournamentError("Onbekende poule");
  if (target.id === from.group_id) throw new TournamentError("De speler zit al in deze poule");
  if (started([...groupIds])) throw new TournamentError("Er is al een poulewedstrijd opgeroepen of gespeeld: wissel de speler met iemand uit de andere poule");
  const fromGroup = from.group_id;
  if (s.group_entries.filter((x) => x.group_id === fromGroup).length - 1 < 2) throw new TournamentError("Er moeten minstens 2 spelers in een poule blijven");
  from.group_id = target.id;
  from.position = Math.max(0, ...s.group_entries.filter((x) => x.group_id === target.id && x !== from).map((x) => x.position)) + 1;
  tx.touch("tournament_group_entry", from);
  s.group_entries.filter((x) => x.group_id === fromGroup).sort((a, b) => a.position - b.position).forEach((x, i) => {
    x.position = i + 1;
    tx.touch("tournament_group_entry", x);
  });
  tx.remove("tournament_match", s.matches, (m) => m.series_id === seriesId && m.group_id !== null);
  groupMatches(tx, seriesId);
  assignUmpires(tx, seriesId, true);
  tx.log(`${ser.name}: ${pname(playerId)} verplaatst van poule ${gnum(fromGroup)} naar poule ${target.number}`);
}

/**
 * Tie the groups of a series to a fixed table in one go: poule 1 to table `from`, poule 2 to the next table, ...
 * With more groups than tables, it starts again at `from` and groups share a table.
 */
export function assignGroupTables(tx: Tx, seriesId: string, from?: number | null) {
  const ser = series(tx.s, seriesId);
  const t = tx.s.tournament;
  const groups = seriesGroups(tx.s, seriesId);
  if (!groups.length) throw new TournamentError("Deze reeks heeft (nog) geen poules");
  const start = from === undefined || from === null ? ser.table_from ?? 1 : Number(from);
  if (!Number.isInteger(start) || start < 1 || start > t.tables) throw new TournamentError(`Kies een begintafel van 1 tot ${t.tables}`);
  const seriesEnd = ser.table_from && start >= ser.table_from && start <= (ser.table_to ?? ser.table_from) ? ser.table_to ?? ser.table_from : null;
  const end = Math.min(seriesEnd ?? t.tables, t.tables);
  const count = end - start + 1;
  groups.forEach((g, i) => { g.table_no = start + (i % count); tx.touch("tournament_group", g); });
  tx.log(`${ser.name}: poules gekoppeld aan tafel ${start}${groups.length > 1 ? ` tot ${start + Math.min(groups.length, count) - 1}` : ""}`);
}

export function setGroupTable(tx: Tx, groupId: string, table: number | null) {
  const g = must(tx.s.groups.find((x) => x.id === groupId));
  const ser = series(tx.s, g.series_id);
  let n: number | null = null;
  if (table !== undefined && table !== null) {
    n = Number(table);
    if (!Number.isInteger(n) || n < 1 || n > tx.s.tournament.tables) throw new TournamentError(`Kies een tafel van 1 tot ${tx.s.tournament.tables}`);
  }
  g.table_no = n;
  tx.touch("tournament_group", g);
  tx.log(`${ser.name} poule ${g.number}: ${n ? `vaste tafel ${n}` : "geen vaste tafel meer"}`);
}

export function clearGroupTables(tx: Tx, seriesId: string) {
  const ser = series(tx.s, seriesId);
  for (const g of seriesGroups(tx.s, seriesId)) { g.table_no = null; tx.touch("tournament_group", g); }
  tx.log(`${ser.name}: koppeling poules aan tafels gewist`);
}

function maybeStartKnockout(tx: Tx, seriesId: string) {
  const ser = series(tx.s, seriesId);
  if (ser.stage !== "groups") return;
  if (tx.s.matches.some((m) => m.series_id === seriesId && m.group_id && m.status !== "done")) return;
  const groups = seriesGroups(tx.s, seriesId);
  if (groups.length === 1 || ser.qualifiers < 1) {
    ser.stage = "done";
    tx.touch("tournament_series", ser);
    return;
  }
  const qualified = groups.map((g) => groupStandings(tx.s, g.id).filter((r) => !r.withdrawn).slice(0, ser.qualifiers).map((r) => r.player_id));
  const last = Math.max(...seriesMatches(tx.s, seriesId).map((m) => m.number));
  ser.stage = "knockout";
  tx.touch("tournament_series", ser);
  insertKnockout(tx, seriesId, slotsFromGroups(qualified), last + 1);
}

/** Put a player into a later knockout match (the winner into the next round, a semi-final loser into the kleine finale). */
function placeIn(tx: Tx, seriesId: string, round: number, position: number, side: 1 | 2, playerId: string | null) {
  const target = tx.s.matches.find((m) => m.series_id === seriesId && m.round === round && m.position === position);
  if (!target) return;
  if (target.status === "playing" || target.status === "done") throw new TournamentError(`${roundName(round)} is al gestart; pas eerst die wedstrijd aan`);
  if (side === 1) target.player1_id = playerId; else target.player2_id = playerId;
  target.version++;
  target.status = target.player1_id && target.player2_id ? "ready" : "waiting";
  tx.touch("tournament_match", target);
  autoUmpire(tx, target);
}

/** After a knockout match: winner to the next round, semi-final loser to the kleine finale, series done when all is played. */
function advance(tx: Tx, m: Match) {
  const next = nextMatch(m.round!, m.position!);
  if (next) placeIn(tx, m.series_id, next.round, next.position, next.side, m.winner_id);
  if (m.round === 4 && m.player1_id && m.player2_id) {
    placeIn(tx, m.series_id, 1, 0, (m.position! + 1) as 1 | 2, m.winner_id === m.player1_id ? m.player2_id : m.player1_id);
  }
  if (!tx.s.matches.some((x) => x.series_id === m.series_id && x.round !== null && x.status !== "done")) {
    const ser = series(tx.s, m.series_id);
    ser.stage = "done";
    tx.touch("tournament_series", ser);
  }
}

// ---------- umpires ----------
// Every match gets an umpire, chosen so that everybody umpires about as often:
// - group match: a player of the same group who does not play that match;
// - first knockout round after the groups: a player who did not qualify, preferably from the group of one of the two players;
// - later rounds: the loser of a match that fed into this one;
// - or, when the series is set to officials, the official who umpired least.
// An umpire chosen by hand stays.

function umpireCounts(s: State) {
  const counts = new Map<string, number>();
  for (const m of s.matches) {
    const p = entry(s, m.umpire_entry_id);
    for (const k of p ? keysOf(p) : m.umpire_name ? [`o:${m.umpire_name}`] : []) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

type Candidate = Entry & { preferred?: boolean };

function umpireCandidates(s: State, m: Match, ser: Series): Candidate[] {
  const inMatch = (id: string) => id === m.player1_id || id === m.player2_id;
  if (m.group_id) return groupMembers(s, m.group_id).filter((p) => !inMatch(p.id));
  const first = Math.max(...seriesMatches(s, m.series_id).map((x) => x.round ?? 0));
  const notQualified = () => {
    const out: Candidate[] = [];
    for (const g of seriesGroups(s, m.series_id)) {
      const rows = groupStandings(s, g.id);
      const mine = rows.some((r) => inMatch(r.player_id));
      for (const r of rows.slice(ser.qualifiers).filter((x) => !x.withdrawn)) out.push({ ...r.player, preferred: mine });
    }
    return [...out.filter((p) => p.preferred), ...out.filter((p) => !p.preferred)];
  };
  if (m.round === first || m.round === 1) return notQualified();
  const feeders = s.matches.filter((f) => f.series_id === m.series_id && f.round === m.round! * 2
    && (f.position === m.position! * 2 || f.position === m.position! * 2 + 1) && f.status === "done" && f.walkover !== 2);
  const losers = feeders.map((f) => (f.winner_id === f.player1_id ? f.player2_id : f.player1_id)).filter((id): id is string => !!id && !inMatch(id));
  if (losers.length) return losers.map((id) => must(entry(s, id)));
  return notQualified();
}

function knockedOut(s: State, m: Match): Entry[] {
  const lost = s.matches.filter((x) => x.series_id === m.series_id && x.round && x.status === "done" && x.walkover === 0)
    .map((x) => (x.winner_id === x.player1_id ? x.player2_id : x.player1_id));
  const plays = new Set(s.matches.filter((x) => x.series_id === m.series_id && x.status !== "done").flatMap((x) => [x.player1_id, x.player2_id]));
  return [...new Set(lost)].filter((id): id is string => !!id && !plays.has(id)).map((id) => must(entry(s, id)));
}

/** `busy`: people at a table now; they are not chosen (an official only when there is nobody else). */
function pickUmpire(s: State, m: Match, ser: Series, counts: Map<string, number>, busy?: Busy): { entry_id?: string; name?: string } | null {
  if (ser.umpire_mode === "none") return null;
  if (ser.umpire_mode === "officials") {
    const all = s.tournament.officials;
    if (!all.length) return null;
    const free = all.filter((o) => !busy?.has(`o:${o}`));
    const list = free.length ? free : all;
    return { name: list.reduce((best, o) => ((counts.get(`o:${o}`) ?? 0) < (counts.get(`o:${best}`) ?? 0) ? o : best), list[0]) };
  }
  const free = (list: Candidate[]) => (busy ? list.filter((p) => !keysOf(p).some((k) => busy.has(k))) : list);
  let cands = free(umpireCandidates(s, m, ser));
  // Knockout, and everybody meant for it is at a table: anyone of the series who is out already.
  if (!cands.length && busy && m.round) cands = free(knockedOut(s, m));
  if (!cands.length) return null;
  let best: { p: Candidate; n: number; pref: number } | null = null;
  for (const p of cands) {
    const n = Math.max(...keysOf(p).map((k) => counts.get(k) ?? 0));
    const pref = p.preferred === false ? 1 : 0;
    if (!best || n < best.n || (n === best.n && pref < best.pref)) best = { p, n, pref };
  }
  return { entry_id: best!.p.id };
}

function saveUmpire(tx: Tx, m: Match, u: { entry_id?: string; name?: string } | null, counts?: Map<string, number>) {
  m.umpire_entry_id = u?.entry_id ?? null;
  m.umpire_name = u?.name ?? null;
  tx.touch("tournament_match", m);
  if (u && counts) {
    for (const k of u.entry_id ? keysOf(must(entry(tx.s, u.entry_id))) : [`o:${u.name}`]) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
}

const umpireIsPlaying = (m: Match) => !!m.umpire_entry_id && (m.umpire_entry_id === m.player1_id || m.umpire_entry_id === m.player2_id);

/** (Re)choose the umpires of the open matches of a series that were not chosen by hand. Without `redo` only matches without one. */
export function assignUmpires(tx: Tx, seriesId: string, redo = false) {
  const s = tx.s;
  const ser = series(s, seriesId);
  const open = s.matches
    .filter((m) => m.series_id === seriesId && (m.status === "ready" || m.status === "waiting") && m.walkover === 0 && m.player1_id && m.player2_id)
    .filter((m) => umpireIsPlaying(m) || (!m.umpire_manual && (redo || (!m.umpire_entry_id && !m.umpire_name))))
    .sort((a, b) => (a.group_id ? 0 : 1) - (b.group_id ? 0 : 1) || (b.round ?? 0) - (a.round ?? 0) || a.number - b.number);
  for (const m of open) Object.assign(m, { umpire_entry_id: null, umpire_name: null, umpire_manual: false });
  const counts = umpireCounts(s);
  for (const m of open) saveUmpire(tx, m, pickUmpire(s, m, ser, counts), counts);
}

function autoUmpire(tx: Tx, m: Match) {
  if (!m.player1_id || !m.player2_id) return;
  if (!umpireIsPlaying(m) && (m.umpire_manual || m.umpire_entry_id || m.umpire_name)) return;
  Object.assign(m, { umpire_entry_id: null, umpire_name: null, umpire_manual: false });
  saveUmpire(tx, m, pickUmpire(tx.s, m, series(tx.s, m.series_id), umpireCounts(tx.s)));
}

/** Change the umpire by hand: { entry_id }, { name } (an official, or anyone), or { auto: true }. */
export function setUmpire(tx: Tx, matchId: string, input: { entry_id?: string; name?: string; auto?: boolean }) {
  const m = match(tx.s, matchId);
  const ser = series(tx.s, m.series_id);
  if (input.auto) {
    Object.assign(m, { umpire_entry_id: null, umpire_name: null, umpire_manual: false });
    if (m.status === "playing") saveUmpire(tx, m, pickUmpire(tx.s, m, ser, umpireCounts(tx.s), busyPeople(tx.s, m.id)));
    else autoUmpire(tx, m);
  } else if (input.entry_id) {
    const p = tx.s.entries.find((e) => e.id === input.entry_id && e.series_id === ser.id);
    if (!p) throw new TournamentError("Kies een speler van deze reeks");
    if (p.id === m.player1_id || p.id === m.player2_id) throw new TournamentError("Een speler kan zijn eigen wedstrijd niet arbitreren");
    const at = m.status === "playing" ? busyAt(busyPeople(tx.s, m.id), p) : null;
    if (at) throw new TournamentError(at);
    Object.assign(m, { umpire_entry_id: p.id, umpire_name: null, umpire_manual: true });
  } else {
    Object.assign(m, { umpire_entry_id: null, umpire_name: String(input.name ?? "").trim().slice(0, 60) || null, umpire_manual: true });
  }
  tx.touch("tournament_match", m);
  tx.log(`${ser.name} wedstrijd ${m.number}: scheidsrechter ${matchView(tx.s, m.id).umpire?.name ?? "geen"}`);
}

/** Who can umpire this match: players of the series (not in the match) and the officials. */
export function umpireOptions(s: State, matchId: string) {
  const m = match(s, matchId);
  const groupOf = new Map<string, number>();
  for (const g of seriesGroups(s, m.series_id)) for (const x of s.group_entries.filter((y) => y.group_id === g.id)) groupOf.set(x.entry_id, g.number);
  const players = s.entries.filter((p) => p.series_id === m.series_id && !p.absent && p.id !== m.player1_id && p.id !== m.player2_id)
    .map((p) => ({ id: p.id, name: entryName(p)!, group: groupOf.get(p.id) ?? null }))
    .sort((a, b) => (a.group ?? 99) - (b.group ?? 99) || a.name.localeCompare(b.name));
  return { players, officials: s.tournament.officials };
}

// ---------- results ----------

/** Check a list of set scores and return the winner side (1 or 2). `start` = the points each set starts with (handicap). */
export function validateSets(sets: [number, number][], bestOf: number, start?: [number, number] | null): 1 | 2 {
  const need = Math.ceil(bestOf / 2);
  let w1 = 0;
  let w2 = 0;
  for (const [i, set] of sets.entries()) {
    if (!Array.isArray(set) || set.length !== 2 || !set.every((x) => Number.isInteger(x) && x >= 0)) throw new TournamentError(`Set ${i + 1} is onvolledig`);
    const [a, b] = set;
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    if (hi < 11 || hi - lo < 2 || (hi > 11 && hi - lo !== 2)) throw new TournamentError(`Set ${i + 1} (${a}-${b}) is geen geldige stand`);
    if (start && (a < start[0] || b < start[1])) throw new TournamentError(`Set ${i + 1} (${a}-${b}): met handicap start elke set op ${start.join("-")}`);
    if (w1 === need || w2 === need) throw new TournamentError("Er zijn meer sets ingegeven dan nodig");
    if (a > b) w1++; else w2++;
  }
  if (w1 !== need && w2 !== need) throw new TournamentError(`Een speler moet ${need} sets winnen`);
  return w1 === need ? 1 : 2;
}

export type ResultInput = { sets?: [number, number][]; walkover?: 1 | 2; wo_reason?: string | null; overwrite?: boolean };

function sameResult(m: Match, input: ResultInput) {
  if (input.walkover) return m.walkover === 1 && m.winner_id === (Number(input.walkover) === 1 ? m.player1_id : m.player2_id);
  const sets = (input.sets ?? []).map((x) => x.map(Number));
  return m.walkover === 0 && JSON.stringify(sets) === JSON.stringify(m.sets);
}

/**
 * Save a result: { sets } or { walkover: side that WINS by forfeit }. `version` is the version of the match
 * the device last saw. If someone else saved another result since, that is a conflict (409, with the saved
 * result in `data.conflict`) unless `overwrite`; the same result is fine (returns { same: true }).
 */
export function recordResult(tx: Tx, matchId: string, input: ResultInput, version?: number): { same?: boolean } {
  const s = tx.s;
  const m = match(s, matchId);
  if (!m.player1_id || !m.player2_id) throw new TournamentError("De spelers van deze wedstrijd zijn nog niet bekend");
  if (m.walkover === 2) throw new TournamentError("Dit is een bye");
  const ser = series(s, m.series_id);
  if (ser.closed_at) throw new TournamentError("Deze reeks is afgesloten. Heropen ze eerst bij Beheer om iets te wijzigen.");
  if (m.status === "done" && version !== undefined && Number(version) !== m.version && !input.overwrite) {
    if (sameResult(m, input)) return { same: true };
    throw new TournamentError("Voor deze wedstrijd is al een andere uitslag ingegeven", 409, { conflict: matchView(s, m.id) });
  }
  let side: 1 | 2;
  let sets: [number, number][] = [];
  let walkover = 0;
  if (input.walkover) {
    side = Number(input.walkover) as 1 | 2;
    if (side !== 1 && side !== 2) throw new TournamentError("Kies wie wint door forfait");
    walkover = 1;
  } else {
    sets = (input.sets ?? []).map((x) => x.map(Number) as [number, number]);
    side = validateSets(sets, ser.best_of, matchView(s, m.id).handicap);
  }
  const winner = side === 1 ? m.player1_id : m.player2_id;
  const wasDone = m.status === "done";
  const changedWinner = wasDone && m.winner_id !== winner;
  if (wasDone && !m.round && ser.stage !== "groups") throw new TournamentError("Het afvalschema is al gemaakt; een poule-uitslag kan niet meer wijzigen");
  Object.assign(m, { status: "done", sets, winner_id: winner, walkover, wo_reason: walkover ? input.wo_reason ?? m.wo_reason ?? null : null,
    finished_at: tx.iso(), version: m.version + 1 });
  tx.touch("tournament_match", m);
  if (m.round) {
    if (!wasDone || changedWinner) advance(tx, m);
  } else {
    maybeStartKnockout(tx, m.series_id);
  }
  const p = (id: string | null) => entry(s, id)?.last_name;
  tx.log(`${ser.name} wedstrijd ${m.number}: ${p(m.player1_id)} - ${p(m.player2_id)} ${walkover ? "forfait" : sets.map((x) => x.join("-")).join(" ")}`);
  return {};
}

// ---------- closing a series, podium ----------

export const FORFEIT_REASONS = ["Niet verwittigd afwezig", "Verwittigd afwezig", "Blessure tijdens de wedstrijd", "Ziek", "Vroegtijdig vertrokken"];

/** Close a finished series; `reasons` for forfeits (per match) and absent players (per entry). */
export function closeSeries(tx: Tx, seriesId: string, reasons: { matches?: Record<string, string>; players?: Record<string, string> } = {}) {
  const ser = series(tx.s, seriesId);
  if (ser.stage !== "done") throw new TournamentError("Een reeks kan pas afgesloten worden als alle wedstrijden gespeeld zijn");
  for (const [id, r] of Object.entries(reasons.matches ?? {})) {
    const m = tx.s.matches.find((x) => x.id === id && x.series_id === seriesId && x.walkover === 1);
    if (m) { m.wo_reason = String(r ?? "").slice(0, 120) || null; tx.touch("tournament_match", m); }
  }
  for (const [id, r] of Object.entries(reasons.players ?? {})) {
    const p = tx.s.entries.find((x) => x.id === id && x.series_id === seriesId);
    if (p) { p.absent_reason = String(r ?? "").slice(0, 120) || null; tx.touch("tournament_entry", p); }
  }
  ser.closed_at = tx.iso();
  tx.touch("tournament_series", ser);
  tx.log(`Reeks ${ser.name} afgesloten`);
}

export function reopenSeries(tx: Tx, seriesId: string) {
  const ser = series(tx.s, seriesId);
  ser.closed_at = null;
  tx.touch("tournament_series", ser);
  tx.log(`Reeks ${ser.name} heropend`);
}

export function setPhoto(tx: Tx, seriesId: string, path: string | null) {
  const ser = series(tx.s, seriesId);
  if (path && !new RegExp(`^${tx.s.tournament.id}/${ser.id}-\\d+\\.jpg$`).test(path)) throw new TournamentError("Ongeldige foto");
  ser.photo_path = path;
  tx.touch("tournament_series", ser);
  tx.log(`Podiumfoto ${ser.name} ${path ? "toegevoegd" : "verwijderd"}`);
}

// ---------- tables ----------

/** Who is at a table now, as player or as umpire (key of the person, or "o:" and the name of an official). */
type Busy = Map<string, { table: number | null; umpires: boolean }>;

function busyPeople(s: State, except?: string): Busy {
  const out: Busy = new Map();
  for (const m of s.matches.filter((x) => x.status === "playing" && x.id !== except)) markBusy(s, out, m);
  return out;
}
function markBusy(s: State, out: Busy, m: Match) {
  const u = entry(s, m.umpire_entry_id);
  for (const k of u ? keysOf(u) : m.umpire_name ? [`o:${m.umpire_name}`] : []) out.set(k, { table: m.table_no, umpires: true });
  for (const id of [m.player1_id, m.player2_id]) { const p = entry(s, id); if (p) keysOf(p).forEach((k) => out.set(k, { table: m.table_no, umpires: false })); }
}
/** "Jan Peeters is scheids aan tafel 3", or null when nobody of this entry is at a table. */
function busyAt(busy: Busy, p: Entry): string | null {
  for (const x of persons(p)) {
    const at = busy.get(personKey(x));
    if (at) return `${x.first_name} ${x.last_name} ${at.umpires ? "is scheids aan" : "speelt nog aan"} tafel ${at.table ?? "?"}`;
  }
  return null;
}

/**
 * Nobody is at two tables: before a match goes to a table, its umpire must be free too. One the app chose is
 * replaced by somebody who is free; one chosen by hand, or when nobody is free, is waited for (`wait`).
 */
function umpireAtCall(s: State, m: Match, busy: Busy): { wait?: string; pick?: { entry_id?: string; name?: string } } {
  const u = entry(s, m.umpire_entry_id);
  const at = u ? busyAt(busy, u) : null;
  if (!at && !(m.umpire_name && !m.umpire_manual && busy.has(`o:${m.umpire_name}`))) return {};
  if (!m.umpire_manual) {
    const players = new Map(busy);
    for (const id of [m.player1_id, m.player2_id]) for (const k of keysOf(must(entry(s, id)))) players.set(k, { table: null, umpires: false });
    const pick = pickUmpire(s, m, series(s, m.series_id), umpireCounts(s), players);
    if (pick) return { pick };
  }
  return at ? { wait: `scheidsrechter ${at}` } : {};
}

export function callMatch(tx: Tx, matchId: string, table: number, version?: number) {
  const s = tx.s;
  const m = match(s, matchId);
  if (version !== undefined && Number(version) !== m.version) throw new TournamentError("Deze wedstrijd is intussen aangepast. Herlaad en probeer opnieuw.", 409);
  if (m.status !== "ready") throw new TournamentError("Deze wedstrijd kan nu niet opgeroepen worden");
  const n = Number(table);
  if (!Number.isInteger(n) || n < 1 || n > s.tournament.tables) throw new TournamentError(`Kies een tafel van 1 tot ${s.tournament.tables}`);
  if (s.matches.some((x) => x.status === "playing" && x.table_no === n)) throw new TournamentError(`Tafel ${n} is bezet`);
  const busy = busyPeople(s);
  for (const id of [m.player1_id, m.player2_id]) {
    const at = busyAt(busy, must(entry(s, id)));
    if (at) throw new TournamentError(at);
  }
  const ump = umpireAtCall(s, m, busy);
  if (ump.wait) throw new TournamentError(`${ump.wait[0].toUpperCase()}${ump.wait.slice(1)}. Kies een andere scheidsrechter of wacht even.`);
  if (ump.pick) saveUmpire(tx, m, ump.pick);
  Object.assign(m, { status: "playing", table_no: n, called_at: tx.iso(), version: m.version + 1 });
  tx.touch("tournament_match", m);
  tx.log(`${series(s, m.series_id).name} wedstrijd ${m.number} naar tafel ${n}`);
}

export function uncallMatch(tx: Tx, matchId: string) {
  const m = match(tx.s, matchId);
  if (m.status !== "playing") throw new TournamentError("Deze wedstrijd staat niet aan een tafel");
  Object.assign(m, { status: "ready", table_no: null, called_at: null, version: m.version + 1 });
  tx.touch("tournament_match", m);
  tx.log(`Wedstrijd ${m.number} van tafel gehaald`);
}

function lastFinished(s: State) {
  const out = new Map<string, number>();
  for (const m of s.matches.filter((x) => x.status === "done" && x.walkover === 0 && x.finished_at)) {
    for (const id of [m.player1_id, m.player2_id]) {
      const p = entry(s, id);
      if (!p) continue;
      const t = Date.parse(m.finished_at!);
      for (const k of keysOf(p)) if (!out.has(k) || out.get(k)! < t) out.set(k, t);
    }
  }
  return out;
}

const hhmm = (d: Date) => d.toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" });

/**
 * Matches that can be played, in the order they should go to a table: series that start earliest first,
 * then round by round over all groups, knockout from the first round to the final (kleine finale just before).
 * Each gets `blocked` (players still playing) and `wait` (start time, rest, the group's table, or a player or
 * the umpire who is at another table).
 */
export function playQueue(s: State, at = new Date()) {
  const rows = s.matches.filter((m) => m.status === "ready");
  const slotInGroup = new Map<string, number>();
  for (const g of new Set(rows.filter((r) => r.group_id).map((r) => r.group_id!))) {
    s.matches.filter((m) => m.group_id === g).sort((a, b) => a.number - b.number).forEach((m, i) => slotInGroup.set(m.id, i));
  }
  const ser = new Map(s.series.map((x) => [x.id, x]));
  const key = (r: Match): (string | number)[] => [ser.get(r.series_id)!.start_time ?? "", r.group_id ? 0 : 1,
    r.group_id ? slotInGroup.get(r.id)! : -(r.round === 1 ? 3 : r.round!), ser.get(r.series_id)!.name, r.group_id ? r.number : r.position!];
  rows.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return 0;
  });
  const busy = busyPeople(s);
  const usedTables = new Set(s.matches.filter((m) => m.status === "playing").map((m) => m.table_no));
  const rested = lastFinished(s);
  const restMs = s.tournament.rest_minutes * 60_000;
  return rows.map((r) => {
    const m = matchView(s, r.id);
    const players = [m.player1!, m.player2!];
    const blocked = players.filter((p) => p.keys.some((k) => busy.get(k)?.umpires === false)).map((p) => p.name);
    let wait: string | null = null;
    const startTime = ser.get(r.series_id)!.start_time;
    const start = startTime ? new Date(startTime) : null;
    if (start && start > at) wait = `start ${hhmm(start)}`;
    for (const p of players) {
      const until = Math.max(...p.keys.map((k) => rested.get(k) ?? 0)) + restMs;
      if (restMs && until > at.getTime()) wait = `${p.name} rust tot ${hhmm(new Date(until))}`;
    }
    // Knockout: a round starts only when the whole previous round of the series is played
    // (the final and the kleine finale after both semi-finals).
    if (!wait && r.round) {
      const before = r.round === 1 ? 2 : r.round;
      const open = s.matches.filter((x) => x.series_id === r.series_id && x.round && x.round > before && x.status !== "done");
      if (open.length) wait = `wacht tot ${roundName(Math.min(...open.map((x) => x.round!)))} gespeeld is`;
    }
    if (!wait && m.group_table && usedTables.has(m.group_table)) wait = `wacht op tafel ${m.group_table}`;
    if (!wait && !blocked.length) {
      wait = players.map((p) => busyAt(busy, must(entry(s, p.id)))).find((x) => x) ?? umpireAtCall(s, r, busy).wait ?? null;
    }
    return { ...m, blocked, wait };
  });
}

function tablesFor(m: MatchView, free: number[], reserved: Set<number>) {
  if (m.group_table) return free.includes(m.group_table) ? [m.group_table] : [];
  if (m.own_tables.length) return free.filter((n) => m.own_tables.includes(n));
  if (m.table_from) {
    const to = m.table_to ?? m.table_from;
    return free.filter((n) => n >= m.table_from! && n <= to);
  }
  return [...free.filter((n) => !reserved.has(n)), ...free.filter((n) => reserved.has(n))];
}

/** Send waiting matches to free tables, in the order of playQueue. Returns the matches that were called. */
export function fillTables(tx: Tx, at = tx.now) {
  const s = tx.s;
  const used = new Set(s.matches.filter((m) => m.status === "playing").map((m) => m.table_no));
  let free = Array.from({ length: s.tournament.tables }, (_, i) => i + 1).filter((n) => !used.has(n));
  const reserved = new Set<number>();
  for (const ser of s.series.filter((x) => (x.stage === "groups" || x.stage === "knockout") && x.table_from)) {
    for (let n = ser.table_from!; n <= (ser.table_to ?? ser.table_from!); n++) reserved.add(n);
  }
  for (const g of s.groups.filter((x) => x.table_no && s.matches.some((m) => m.group_id === x.id && m.status !== "done"))) reserved.add(g.table_no!);
  const taken = busyPeople(s);
  const called: { id: string; table: number; series: string; number: number }[] = [];
  for (const m of playQueue(s, at)) {
    if (!free.length) break;
    if (m.blocked.length || m.wait) continue;
    const keys = [m.player1!, m.player2!].flatMap((p) => p.keys);
    if (keys.some((k) => taken.has(k))) continue;
    const table = tablesFor(m, free, reserved)[0];
    if (!table) continue;
    const row = match(s, m.id);
    const ump = umpireAtCall(s, row, taken);
    if (ump.wait) continue;
    if (ump.pick) saveUmpire(tx, row, ump.pick);
    Object.assign(row, { status: "playing", table_no: table, called_at: tx.iso(), version: row.version + 1 });
    tx.touch("tournament_match", row);
    free = free.filter((n) => n !== table);
    markBusy(s, taken, row);
    called.push({ id: m.id, table, series: m.series, number: m.number });
  }
  if (called.length) tx.log(`Automatisch naar tafel: ${called.map((c) => `${c.series} ${c.number} → ${c.table}`).join(", ")}`);
  return called;
}

// ---------- views ----------

/** One entry on the screens. For a pair the texts hold both players: "Peeters Jan / Maes Piet", "C2 / D0". */
export type PlayerView = {
  id: string; member_id: string | null; name: string; ranking: string | null; club: string | null; club_code: string | null;
  /** The people in it (personKey), to see who is busy or resting. */
  keys: string[];
};
const playerView = (p: Entry | undefined): PlayerView | null => {
  if (!p) return null;
  const both = (f: "ranking" | "club_name" | "member_id") => persons(p).map((x) => x[f]).filter((x) => !!x);
  return {
    id: p.id, name: entryName(p)!, club_code: p.club_code, keys: keysOf(p),
    ranking: both("ranking").join(" / ") || null, club: [...new Set(both("club_name"))].join(" / ") || null, member_id: both("member_id").join(" / ") || null,
  };
};

export type MatchView = Match & {
  series: string; best_of: number; table_from: number | null; table_to: number | null; stage: string; group_number: number | null;
  group_table: number | null; group_match_no: number | null; own_tables: number[];
  player1: PlayerView | null; player2: PlayerView | null;
  /** Handicap series: the points each player starts a set with. */
  handicap: [number, number] | null;
  umpire: { entry_id: string | null; name: string; manual: boolean } | null;
};

export function matchView(s: State, id: string): MatchView {
  const m = match(s, id);
  const ser = series(s, m.series_id);
  const g = m.group_id ? s.groups.find((x) => x.id === m.group_id) : undefined;
  const ump = entry(s, m.umpire_entry_id);
  const [p1, p2] = [entry(s, m.player1_id), entry(s, m.player2_id)];
  return {
    ...m,
    series: ser.name, best_of: ser.best_of, table_from: ser.table_from, table_to: ser.table_to,
    stage: g ? `Poule ${g.number}` : roundName(m.round!),
    group_number: g?.number ?? null,
    group_table: g?.table_no ?? null,
    // Number within the group (1, 2, 3 ...) on top of the match sheet; `number` is the number in the series.
    group_match_no: g ? s.matches.filter((x) => x.group_id === g.id && x.number <= m.number).length : null,
    own_tables: g ? [] : [...new Set(seriesGroups(s, ser.id).map((x) => x.table_no).filter((n): n is number => !!n))].sort((a, b) => a - b),
    player1: playerView(p1),
    player2: playerView(p2),
    handicap: ser.handicap && !ser.doubles && p1 && p2 ? handicapStart(p1.ranking, p2.ranking, ser.gender === "D") : null,
    umpire: ump || m.umpire_name ? { entry_id: ump?.id ?? null, name: ump ? entryName(ump)! : m.umpire_name!, manual: m.umpire_manual } : null,
  };
}

/** Final places of a series: [{ place, player }], empty while not known. */
type PodiumGroup = { standings: { rank: number; player: PlayerView }[]; matches: MatchView[] };
function podium(groups: PodiumGroup[], knockout: MatchView[]): { place: number; player: PlayerView | null }[] {
  const final = knockout.find((m) => m.round === 2);
  const loser = (m: MatchView) => (m.winner_id === m.player1_id ? m.player2 : m.player1);
  const winner = (m: MatchView) => (m.winner_id === m.player1_id ? m.player1 : m.player2);
  if (final) {
    if (final.status !== "done") return [];
    const out = [{ place: 1, player: winner(final) }, { place: 2, player: loser(final) }];
    const third = knockout.find((m) => m.round === 1);
    if (third?.status === "done") out.push({ place: 3, player: winner(third) }, { place: 4, player: loser(third) });
    else if (!third) for (const m of knockout.filter((x) => x.round === 4 && x.status === "done" && x.walkover !== 2)) out.push({ place: 3, player: loser(m) });
    return out.filter((r) => r.player);
  }
  if (groups.length === 1 && groups[0].matches.every((m) => m.status === "done")) {
    return groups[0].standings.slice(0, 4).map((r) => ({ place: r.rank, player: r.player }));
  }
  return [];
}

/**
 * Final place of every player of a finished series (1, 2, 3, 5, 9 ...: the losers of a round share a place).
 * After the knockout come the players who stayed in the groups, by their place in the group.
 */
export function finalPlaces(s: State, id: string): Map<string, number> {
  const places = new Map<string, number>();
  if (series(s, id).stage !== "done") return places;
  const ko = s.matches.filter((m) => m.series_id === id && m.round);
  const inKo = new Set(ko.flatMap((m) => [m.player1_id, m.player2_id]).filter((x): x is string => !!x));
  for (const m of ko) {
    if (m.walkover === 2) continue;
    const loser = m.winner_id === m.player1_id ? m.player2_id : m.player1_id;
    if (m.round === 2 && m.winner_id) places.set(m.winner_id, 1);
    if (m.round === 1) {
      if (m.winner_id) places.set(m.winner_id, 3);
      if (loser) places.set(loser, 4);
    } else if (loser && !places.has(loser)) {
      places.set(loser, m.round! / 2 + 1);
    }
  }
  let next = inKo.size + 1;
  const rest = seriesGroups(s, id).flatMap((g) => groupStandings(s, g.id)).filter((r) => !inKo.has(r.player_id) && !r.withdrawn);
  for (const rank of [...new Set(rest.map((r) => r.rank))].sort((a, b) => a - b)) {
    const same = rest.filter((r) => r.rank === rank);
    for (const r of same) places.set(r.player_id, next);
    next += same.length;
  }
  return places;
}

export function seriesView(s: State, id: string) {
  const ser = series(s, id);
  const place = (e: Entry) => (ser.doubles ? { strength: strengthOf(e, ser) } : e);
  const players = s.entries.filter((e) => e.series_id === id).sort((a, b) => byStrength(place(a), place(b)));
  const matches = seriesMatches(s, id).map((m) => matchView(s, m.id));
  const groups = seriesGroups(s, id).map((g) => ({
    id: g.id, number: g.number, table_no: g.table_no,
    standings: groupStandings(s, g.id).map((r) => ({ ...r, player: { ...playerView(r.player)!, position: r.player.position } })),
    matches: matches.filter((m) => m.group_id === g.id),
  }));
  const knockout = matches.filter((m) => m.round);
  return {
    ...ser,
    players: players.map((p) => ({ ...playerView(p)!, absent: p.absent, absent_reason: p.absent_reason, added_by_hand: p.added_by_hand, pair: !!p.partner })),
    groups,
    knockout,
    podium: podium(groups, knockout),
    progress: { done: matches.filter((m) => m.status === "done").length, total: matches.length },
  };
}

export function tournamentView(s: State) {
  return {
    ...s.tournament,
    series: [...s.series].sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? "") || a.sort - b.sort || a.name.localeCompare(b.name)).map((ser) => {
      const ms = s.matches.filter((m) => m.series_id === ser.id);
      const ps = s.entries.filter((e) => e.series_id === ser.id);
      return { ...ser, players: ps.length, absent: ps.filter((p) => p.absent).length, matches: ms.length,
        done: ms.filter((m) => m.status === "done").length, playing: ms.filter((m) => m.status === "playing").length };
    }),
  };
}

/** Matches at a table and waiting, with free tables and the latest results. */
export function hallView(s: State, at = new Date()) {
  const ser = new Map(s.series.map((x) => [x.id, x]));
  const sortKey = (m: Match) => `${ser.get(m.series_id)?.start_time ?? ""}|${ser.get(m.series_id)?.name}|${String(m.number).padStart(4, "0")}`;
  const playing = s.matches.filter((m) => m.status === "playing").sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map((m) => matchView(s, m.id));
  const used = new Set(playing.map((m) => m.table_no));
  const recent = s.matches.filter((m) => m.status === "done" && m.walkover !== 2)
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? "")).slice(0, 30).map((m) => matchView(s, m.id));
  return {
    playing, ready: playQueue(s, at),
    free: Array.from({ length: s.tournament.tables }, (_, i) => i + 1).filter((n) => !used.has(n)),
    recent,
  };
}

/** Search a player (name, member number, club), an official umpire (name) or a match number (in the series). */
export function search(s: State, q: string) {
  const text = String(q ?? "").trim().toLowerCase();
  if (text.length < 2 && !/^\d+$/.test(text)) return { players: [], matches: [], umpires: [], people: [] as SearchPerson[] };
  const players = (/^\d{1,4}$/.test(text) ? [] : s.entries)
    .filter((p) => persons(p).some((x) => personMatches(x, text)))
    .slice(0, 25)
    .map((p) => {
      const ge = s.group_entries.find((x) => x.entry_id === p.id);
      const g = ge ? s.groups.find((x) => x.id === ge.group_id) : undefined;
      const mine = s.matches.filter((m) => (m.player1_id === p.id || m.player2_id === p.id) && (m.status === "playing" || m.status === "ready"))
        .sort((a, b) => a.number - b.number).map((m) => matchView(s, m.id));
      const umpire = s.matches.filter((m) => m.umpire_entry_id === p.id && (m.status === "playing" || m.status === "ready"))
        .sort((a, b) => Number(b.status === "playing") - Number(a.status === "playing") || a.number - b.number).map((m) => matchView(s, m.id));
      return {
        ...playerView(p)!, absent: p.absent, series: series(s, p.series_id).name, series_id: p.series_id,
        group: g ? { number: g.number, table_no: g.table_no, rank: groupStandings(s, g.id).find((r) => r.player_id === p.id)?.rank ?? null } : null,
        playing: mine.find((m) => m.status === "playing") ?? null,
        next: mine.filter((m) => m.status === "ready"),
        umpire,
      };
    });
  const matches = /^\d+$/.test(text)
    ? s.matches.filter((m) => m.number === Number(text) && m.walkover !== 2).map((m) => matchView(s, m.id))
    : [];
  // Officials (umpires that are not players) by name, with the matches they umpire now or next.
  const officials = new Map<string, MatchView[]>();
  if (!/^\d+$/.test(text)) {
    for (const name of s.tournament.officials ?? []) if (name.toLowerCase().includes(text)) officials.set(name, []);
    for (const m of s.matches.filter((x) => !x.umpire_entry_id && x.umpire_name && (x.status === "playing" || x.status === "ready"))
      .sort((a, b) => Number(b.status === "playing") - Number(a.status === "playing") || a.number - b.number)) {
      if (!m.umpire_name!.toLowerCase().includes(text)) continue;
      officials.set(m.umpire_name!, [...(officials.get(m.umpire_name!) ?? []), matchView(s, m.id)]);
    }
  }
  const umpires = [...officials].slice(0, 25).map(([name, umpire]) => ({ name, umpire }));
  return { players, matches, umpires, people: searchPeople(s, text, umpires) };
}

/** One person in the search results: all their series together, what they play and umpire now or next. */
export type SearchPerson = {
  key: string; name: string; club: string | null; official: boolean;
  series: { id: string; name: string; group: number | null; table_no: number | null; entry_id: string | null; absent: boolean; stage: Series["stage"] }[];
  playing: MatchView | null; next: MatchView | null; umpire: MatchView[];
};

const openFirst = (a: Match, b: Match) => Number(b.status === "playing") - Number(a.status === "playing") || a.number - b.number;

const personMatches = (p: Entry, text: string) => [`${p.last_name} ${p.first_name}`, `${p.first_name} ${p.last_name}`, p.member_id, p.club_name]
  .some((x) => String(x ?? "").toLowerCase().includes(text));

/** Cards for the given people (by personKey), e.g. the favourites on the live page. */
export function peopleCards(s: State, keys: Iterable<string>): SearchPerson[] {
  const want = new Set(keys);
  const out = buildPeople(s, (p) => want.has(personKey(p)), Infinity);
  return [...want].map((k) => out.find((x) => x.key === k)).filter((x): x is SearchPerson => !!x);
}

/** All tournament_entry ids of these people (they can play several series). */
export const peopleEntryIds = (s: State, keys: Iterable<string>) => {
  const want = new Set(keys);
  return s.entries.filter((p) => keysOf(p).some((k) => want.has(k))).map((p) => p.id);
};

function searchPeople(s: State, text: string, officials: { name: string; umpire: MatchView[] }[]): SearchPerson[] {
  if (/^\d+$/.test(text)) return [];
  const out = buildPeople(s, (p) => personMatches(p, text), 25);
  for (const o of officials) out.push({ key: `o:${o.name}`, name: o.name, club: null, official: true, series: [], playing: null, next: null, umpire: o.umpire });
  return out;
}

function buildPeople(s: State, match: (p: Entry) => boolean, limit: number): SearchPerson[] {
  const people = new Map<string, Entry[]>();
  for (const p of s.entries.flatMap(persons)) {
    if (!match(p)) continue;
    const key = personKey(p);
    people.set(key, [...(people.get(key) ?? []), p]);
  }
  const order = new Map(s.series.map((x) => [x.id, `${x.start_time ?? ""}|${x.name}`]));
  return [...people].slice(0, limit).map(([key, es]) => {
    const ids = new Set(es.map((p) => p.id));
    const open = s.matches.filter((m) => m.status === "playing" || m.status === "ready");
    const mine = open.filter((m) => ids.has(m.player1_id ?? "") || ids.has(m.player2_id ?? "")).sort(openFirst);
    return {
      key, name: entryName(es[0])!, club: es[0].club_name, official: false,
      series: es.sort((a, b) => (order.get(a.series_id) ?? "").localeCompare(order.get(b.series_id) ?? "")).map((p) => {
        const ge = s.group_entries.find((x) => x.entry_id === p.id);
        const g = ge ? s.groups.find((x) => x.id === ge.group_id) : undefined;
        const ser = series(s, p.series_id);
        return { id: ser.id, name: ser.name, group: g?.number ?? null, table_no: g?.table_no ?? null, entry_id: p.id, absent: p.absent, stage: ser.stage };
      }),
      playing: mine.find((m) => m.status === "playing") ? matchView(s, mine.find((m) => m.status === "playing")!.id) : null,
      next: mine.find((m) => m.status === "ready") ? matchView(s, mine.find((m) => m.status === "ready")!.id) : null,
      umpire: open.filter((m) => ids.has(m.umpire_entry_id ?? "")).sort(openFirst).map((m) => matchView(s, m.id)),
    };
  });
}

/** Results as CSV in the same format as "Results (CSV)" on tornooien.vttl.be. Handicap matches and doubles do not count for the ranking. */
export function resultsCsv(s: State) {
  const ser = new Map(s.series.map((x) => [x.id, x]));
  return s.matches
    .filter((m) => m.status === "done" && m.walkover === 0 && m.player1_id && m.player2_id && !ser.get(m.series_id)?.handicap && !ser.get(m.series_id)?.doubles)
    .sort((a, b) => ser.get(a.series_id)!.name.localeCompare(ser.get(b.series_id)!.name) || a.number - b.number)
    .map((m) => {
      const x = ser.get(m.series_id)!;
      const a = m.sets.filter(([p, q]) => p > q).length;
      return ["T", s.tournament.season ?? "", s.tournament.tabt_id ?? "", x.category, x.gender, x.name, "", m.number,
        entry(s, m.player1_id)?.member_id ?? "", entry(s, m.player2_id)?.member_id ?? "", `${a}-${m.sets.length - a}`].join(";");
    })
    .map((l) => `${l}\r\n`).join("");
}

/** An empty tournament, for tests and for a tournament that is not saved yet. */
export function emptyState(t: Partial<Tournament> = {}): State {
  return {
    tournament: {
      id: uuid(), org_type: "club", org_id: uuid(), club_id: null, tabt_id: null, season: null, name: "Tornooi", date_from: null, date_to: null, venue: null,
      tables: 10, auto_tables: false, rest_minutes: 0, third_place: false, officials: [], notify_players: false, print_per_page: 4, print_order: "tafel",
      public_token: "", revision: 0, imported_at: null, ...t,
    },
    series: [], entries: [], groups: [], group_entries: [], matches: [],
  };
}
export { roundName } from "./knockout.ts";

/**
 * The public part of a tournament (public.tournament_public: published series only, without member numbers)
 * as a State, so the same views work on the live page.
 */
export function publicState(p: {
  tournament: Partial<Tournament> & { id: string; name: string };
  series: (Partial<Series> & { id: string; name: string })[];
  entries: (Partial<Entry> & { id: string; series_id: string })[];
  groups: Group[]; group_entries: GroupEntry[]; matches: Match[];
}): State {
  const base = emptyState({ ...p.tournament });
  return {
    tournament: base.tournament,
    series: p.series.map((x, i) => ({
      tournament_id: base.tournament.id, tabt_id: null, gender: "H", category: "SEN", start_time: null, table_from: null, table_to: null,
      format: "groups", group_size: 3, qualifiers: 2, best_of: 5, draw_seed: null, stage: "registration", umpire_mode: "none",
      published: true, closed_at: null, photo_path: null, sort: i, handicap: false, rankings: [], doubles: false, ...x,
    })),
    entries: p.entries.map((x) => ({
      tournament_id: base.tournament.id, member_id: null, first_name: null, last_name: null, ranking: null, club_code: null, club_name: null,
      absent: false, absent_reason: null, added_by_hand: false, ...x,
      partner: x.partner ? { ...x.partner, member_id: null, club_code: null } : null,
    })),
    groups: p.groups, group_entries: p.group_entries,
    matches: p.matches.map((m) => ({ ...m, wo_reason: null })),
  };
}
