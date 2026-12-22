// Shared helpers for the club section: organisations (club, wing, federation) and the
// interclub lineup warnings ("only obvious errors", as Nico asked).
import { RESERVE_MATCHES, type Membership } from "./member-status.ts";

export const ORG_TYPES = ["club", "wing", "federation"] as const;
export type OrgType = (typeof ORG_TYPES)[number];
export function isOrgType(v: string): v is OrgType {
  return (ORG_TYPES as readonly string[]).includes(v);
}

export type MyOrg = {
  org_type: OrgType;
  org_id: string;
  name: string;
  functions: string[];
  board: boolean;
  money: boolean;
  admin: boolean;
  volunteers: boolean;
  interclub: boolean;
};

// Kind of competition: each has its own strength list, teams (A, B, ...) and week numbers. The cup and
// the leisure competition ("Vrijetijd") have no strength list, so the index rules do not apply.
export const CATEGORIES = ["men", "women", "veterans", "youth", "cup", "leisure"] as const;
export type Category = (typeof CATEGORIES)[number];

export type BoardMatch = {
  id: string;
  date: string;
  time: string | null;
  week: string | null;
  category: Category;
  team: string | null;
  opponent: string | null;
  is_home: boolean | null;
  division: string | null;
  score: string | null;
  team_id: string | null;
  size: number;
  published: string | null;
  note: string | null;
  lineup: { player: string; position: number; status: "pending" | "yes" | "no" }[];
};
export type BoardPlayer = {
  id: string;
  name: string;
  ranking: string | null;
  index?: Partial<Record<Category, number>> | null; // on the strength lists, from TabT
  affiliated?: boolean;
  number?: string | null; // TabT member number
  status?: Membership | null; // as the VTTL knows it: a "recreant-reserve" plays at most 3 matches
  dual?: boolean; // also affiliated with a club abroad
  official?: number; // normal interclub matches played this season, without cup and leisure
  teams: string[];
  weekdays: number[];
  absences: { from: string; to: string }[];
  availability: Record<string, "yes" | "maybe" | "no">;
  cup?: { team: string | null; division: string | null }[]; // cup teams this player already played for this season
  // Official interclub matches already played this season, per team name ("" = unknown team).
  played?: Record<string, number>;
};
// "elsewhere": matches of another competition on the same days, only to spot a player lined up twice.
export type InterclubBoard = { matches: BoardMatch[]; players: BoardPlayer[]; elsewhere?: BoardMatch[] };

// ISO weekday (1 = Monday) of a plain date.
export function isoWeekday(d: string) {
  const day = new Date(`${d}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export type Warning =
  | { kind: "short"; have: number; need: number }
  | { kind: "absent"; player: string }
  | { kind: "weekday"; player: string }
  | { kind: "unavailable"; player: string }
  | { kind: "declined"; player: string }
  | { kind: "leisureStatus"; player: string }
  | { kind: "double"; player: string; other: string }
  | RuleWarning;
// Against the KBTTB rules (C.22): the match can be lost with the maximum score, or a fine follows.
export type RuleWarning =
  | { kind: "tooFew"; have: number; min: number }
  | { kind: "recreational"; player: string }
  | { kind: "reserveLimit"; player: string; played: number; max: number }
  | { kind: "dual"; player: string; other: string }
  | { kind: "cupSquad"; player: string; max: number }
  | { kind: "cupOther"; player: string; team: string }
  | { kind: "noIndex"; player: string }
  | { kind: "place"; player: string; index: number; place: number }
  | { kind: "higher"; player: string; ranking: string; other: string; otherRanking: string; nth: number; team: string }
  | { kind: "order"; player: string; other: string };

// Monday of the week of a plain date.
export function mondayOf(d: string) {
  const day = new Date(`${d}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1 - isoWeekday(d));
  return day.toISOString().slice(0, 10);
}

// Why a player cannot (or should not) play this match; null when fine.
export function playerProblem(p: BoardPlayer | undefined, m: BoardMatch): "absent" | "weekday" | "unavailable" | null {
  if (!p) return null;
  if (p.absences.some((a) => a.from <= m.date && a.to >= m.date)) return "absent";
  if (p.weekdays.includes(isoWeekday(m.date))) return "weekday";
  if (p.availability[m.id] === "no") return "unavailable";
  return null;
}

// Every cup counts its rounds from 1, so "week 1" of two cups are different rounds: only the day counts.
const weekOf = (m: { week: string | null; category: Category }) => (m.category === "cup" ? null : m.week);

// Two matches of the same competition week or the same day: a player can only play one of them.
// Week 3 of the veterans is not week 3 of the men.
export function sameRound(a: BoardMatch, b: BoardMatch) {
  const week = weekOf(a);
  return (!!week && week === weekOf(b) && a.category === b.category) || a.date === b.date;
}

// Matches of the same competition week and strength list: their lineups depend on each other.
function sameList(a: BoardMatch, b: BoardMatch) {
  return a.category === b.category && (a.week && b.week ? a.week === b.week : sameRound(a, b));
}

const isSuper = (m: BoardMatch) => /super/i.test(m.division ?? "");
const teamRank = (m: BoardMatch) => {
  const letter = (m.team ?? "").trim().match(/\s([A-Z])$/)?.[1];
  return letter ? letter.charCodeAt(0) - 65 : null;
};

// Number of a place over all teams of the club: place 1 of the B team is 5 for the men (4 players
// per team) and 4 for the others (3 per team). Superdivisie does not count, it has its own list.
export function placeNumber(board: InterclubBoard, m: BoardMatch, position: number) {
  const rank = teamRank(m);
  if (rank === null || isSuper(m) || !isLeague(m)) return null;
  const above = board.matches.filter((o) => sameList(o, m) && isSuper(o) && (teamRank(o) ?? 99) < rank).length;
  return (rank - above) * (m.category === "men" ? 4 : 3) + position;
}

export const indexOf = (p: BoardPlayer | undefined, category: Category) => p?.index?.[category] ?? null;
// Without any index (TabT not read yet, or a club outside TabT) the index rules cannot be checked.
const hasIndexes = (board: InterclubBoard, category: Category) => board.players.some((p) => indexOf(p, category) !== null);

const isLeague = (m: BoardMatch) => m.category !== "cup" && m.category !== "leisure";

// Intern Reglement 9.2.1.1: a recreational member plays no interclub, a reserve at most 3 matches.
function statusProblem(m: BoardMatch, p: BoardPlayer): RuleWarning | null {
  if (!isLeague(m)) return null;
  if (p.status === "recreational") return { kind: "recreational", player: p.name };
  if (p.status === "reserve" && (p.official ?? 0) >= RESERVE_MATCHES) {
    return { kind: "reserveLimit", player: p.name, played: p.official ?? 0, max: RESERVE_MATCHES };
  }
  return null;
}

// May this player stand on this place, by the strength list? Null when it is fine.
// - C.22.1.1: not lower than the index says: index 4 plays at most on place 4, so not in the B team.
// - C.22.1.4: nobody may be stronger than the third player who really plays in a higher team (women,
//   veterans and youth: the second). With an empty place that is not the player on place 3.
export function ruleProblem(board: InterclubBoard, m: BoardMatch, position: number, p: BoardPlayer | undefined): RuleWarning | null {
  if (!p) return null;
  const status = statusProblem(m, p);
  if (status) return status;
  if (isSuper(m) || !hasIndexes(board, m.category)) return null;
  const index = indexOf(p, m.category);
  if (index === null) return { kind: "noIndex", player: p.name };
  const place = placeNumber(board, m, position);
  if (place === null) return null;
  if (index < place) return { kind: "place", player: p.name, index, place };
  const nth = m.category === "men" ? 3 : 2;
  for (const o of board.matches) {
    if (o.id === m.id || !sameList(o, m) || isSuper(o) || (teamRank(o) ?? 99) >= teamRank(m)!) continue;
    const id = [...o.lineup].sort((a, b) => a.position - b.position)[nth - 1]?.player;
    const other = id === p.id ? undefined : board.players.find((x) => x.id === id);
    const otherIndex = indexOf(other, m.category);
    if (other && otherIndex !== null && index < otherIndex) {
      return { kind: "higher", player: p.name, ranking: p.ranking ?? "", other: other.name, otherRanking: other.ranking ?? "", nth, team: o.team ?? "" };
    }
  }
  return null;
}

// C.22.3.1: within a team from strong to weak by index; the same index in any order.
function orderProblem(board: InterclubBoard, m: BoardMatch): RuleWarning | null {
  const list = [...m.lineup].sort((a, b) => a.position - b.position)
    .map((l) => board.players.find((p) => p.id === l.player))
    .filter((p): p is BoardPlayer => indexOf(p, m.category) !== null);
  const i = list.findIndex((p, k) => k > 0 && indexOf(p, m.category)! < indexOf(list[k - 1], m.category)!);
  return i < 0 ? null : { kind: "order", player: list[i].name, other: list[i - 1].name };
}

// C.25.6 and C.25.7: with fewer players than this the match may not be played. Null = no such rule.
function minPlayers(m: BoardMatch) {
  if (isSuper(m) || !isLeague(m)) return null;
  return m.category === "men" ? 3 : 2;
}

/** A handicap cup team has three fixed players and two reserves for the whole season. */
export const CUP_SQUAD = 5;

// Beker van Vlaanderen, art. 2 (the Beker van België has no fixed list, G.6.2): at most five players in a
// cup team over the season, and nobody who already played for another cup team of the club.
function cupWarnings(board: InterclubBoard, m: BoardMatch): RuleWarning[] {
  if (m.category !== "cup" || /belgi/i.test(m.division ?? "")) return [];
  const same = (c: { team: string | null; division: string | null }) => c.division === m.division;
  const inTeam = (p: BoardPlayer) => !!p.cup?.some((c) => same(c) && c.team === m.team);
  const lineup = m.lineup.flatMap((l) => board.players.find((p) => p.id === l.player) ?? []);
  const out: RuleWarning[] = [];
  for (const p of lineup) {
    const other = p.cup?.find((c) => same(c) && c.team !== m.team);
    if (other) out.push({ kind: "cupOther", player: p.name, team: other.team ?? "" });
  }
  let squad = board.players.filter(inTeam).length;
  for (const p of lineup.filter((x) => !inTeam(x))) if (++squad > CUP_SQUAD) out.push({ kind: "cupSquad", player: p.name, max: CUP_SQUAD });
  return out;
}

export function ruleWarnings(board: InterclubBoard, m: BoardMatch): RuleWarning[] {
  const out: RuleWarning[] = [];
  const min = minPlayers(m);
  if (min && m.lineup.length > 0 && m.lineup.length < min) out.push({ kind: "tooFew", have: m.lineup.length, min });
  for (const l of m.lineup) {
    const w = ruleProblem(board, m, l.position, board.players.find((p) => p.id === l.player));
    if (w) out.push(w);
  }
  // C.18.7.3: one player with a dual affiliation per team.
  const dual = isLeague(m) ? m.lineup.flatMap((l) => board.players.find((p) => p.id === l.player && p.dual) ?? []) : [];
  if (dual.length > 1) out.push({ kind: "dual", player: dual[0].name, other: dual[1].name });
  out.push(...cupWarnings(board, m));
  const order = orderProblem(board, m);
  return order ? [...out, order] : out;
}

// Obvious errors in one match's lineup, looking at the other matches of the same day or week.
export function lineupWarnings(board: InterclubBoard, m: BoardMatch): Warning[] {
  const out: Warning[] = [];
  const byId = new Map(board.players.map((p) => [p.id, p]));
  if (m.lineup.length < m.size) out.push({ kind: "short", have: m.lineup.length, need: m.size });
  for (const l of m.lineup) {
    const p = byId.get(l.player);
    const name = p?.name ?? "?";
    const problem = playerProblem(p, m);
    if (problem) out.push({ kind: problem, player: name });
    if (l.status === "no") out.push({ kind: "declined", player: name });
    if (p?.status === "leisure" && isLeague(m)) out.push({ kind: "leisureStatus", player: name });
    for (const o of [...board.matches, ...(board.elsewhere ?? [])]) {
      if (o.id === m.id) continue;
      if (sameRound(o, m) && o.lineup.some((x) => x.player === l.player)) {
        out.push({ kind: "double", player: name, other: o.team ?? "" });
      }
    }
  }
  return [...out, ...ruleWarnings(board, m)];
}

// Book year label of a date: "2026-2027" when the year starts in July.
export function bookYear(today: string, startMonth = 7) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m >= startMonth ? y : y - 1;
}

// Strength of a Belgian ranking: A (strongest), B0, B2, ... E6, then NG / unknown.
// Lower = stronger. Women's rankings (A1..A20, B0..) follow the same letter-then-number rule.
export function rankingStrength(r: string | null | undefined) {
  const m = (r ?? "").trim().toUpperCase().match(/^([A-F])\s*(\d*)$/);
  if (!m) return 10000;
  return (m[1].charCodeAt(0) - 65) * 100 + (m[2] ? Number(m[2]) : 0);
}

// Players by ranking (strongest first), then by name.
export function byRanking<T extends { ranking: string | null; name: string }>(a: T, b: T) {
  return rankingStrength(a.ranking) - rankingStrength(b.ranking) || a.name.localeCompare(b.name);
}

// Players in the order of a strength list (lowest index first), who is not on it last.
export function byIndex(category: Category) {
  return (a: BoardPlayer, b: BoardPlayer) =>
    (indexOf(a, category) ?? 9999) - (indexOf(b, category) ?? 9999) || byRanking(a, b);
}

// Can this player be lined up for this match: affiliated (TabT member) and not absent,
// not on a weekday they never play, not marked unavailable.
export function canLineUp(p: BoardPlayer, m: BoardMatch) {
  return p.affiliated !== false && !playerProblem(p, m);
}

// Matches played this season: for one team, and in total.
export function playedCount(p: BoardPlayer, team?: string | null) {
  const all = Object.values(p.played ?? {}).reduce((a, b) => a + b, 0);
  const inTeam = team ? Object.entries(p.played ?? {}).reduce((a, [k, n]) => (k.toLowerCase() === team.toLowerCase() ? a + n : a), 0) : 0;
  return { team: inTeam, total: all };
}

// Week overview like MyXNet: how many matches have a full lineup, and how many lined-up
// players confirmed (or declined).
export function weekProgress(board: InterclubBoard) {
  let full = 0;
  let slots = 0;
  let yes = 0;
  let no = 0;
  for (const m of board.matches) {
    if (m.lineup.length >= m.size) full++;
    slots += m.lineup.length;
    yes += m.lineup.filter((l) => l.status === "yes").length;
    no += m.lineup.filter((l) => l.status === "no").length;
  }
  return { matches: board.matches.length, full, slots, yes, no };
}

// Players who said "I can play" for this match and are not lined up anywhere this week:
// the reserves the interclubleider can still use.
export function reserves(board: InterclubBoard, m: BoardMatch) {
  const used = new Set(
    board.matches
      .filter((o) => sameRound(o, m) || o.id === m.id)
      .flatMap((o) => o.lineup.map((l) => l.player)),
  );
  return board.players.filter((p) => p.availability[m.id] === "yes" && !used.has(p.id) && canLineUp(p, m)).sort(byRanking);
}

// --- Competition weeks ("speelweken") ---
export type SeasonMatch = { event_id: string; date: string; week: string | null; category: Category; complete: boolean; published: boolean; team?: string | null; division?: string | null; size?: number };
export type Round = {
  key: string; // in the address: "men-12", or "men-d2026-12-21" for matches without a week number
  category: Category;
  week: string | null;
  from: string;
  to: string;
  main: string; // the day most matches are around (one moved match does not shift the week)
  matches: SeasonMatch[];
};

// The season's matches per kind of competition and competition week, in playing order.
export function seasonRounds(list: SeasonMatch[]): Round[] {
  const groups = new Map<string, SeasonMatch[]>();
  for (const m of list) {
    const key = `${m.category}-${weekOf(m) ?? `d${mondayOf(m.date)}`}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const rounds = [...groups].map(([key, matches]) => {
    const dates = matches.map((m) => m.date).sort();
    const { category } = matches[0];
    const week = weekOf(matches[0]) || null;
    return { key, category, week, from: dates[0], to: dates[dates.length - 1], main: dates[Math.floor((dates.length - 1) / 2)], matches };
  });
  return rounds.sort((a, b) =>
    CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)
    || (a.week && b.week ? a.week.localeCompare(b.week, undefined, { numeric: true }) : a.main.localeCompare(b.main)));
}

// Teams of this competition without a match in the week, although they play before and after it: they are
// "bye" and still hand in a lineup (C.36.2). The cup and the leisure competition do not have this rule.
export function byeTeams(rounds: Round[], round: Round): string[] {
  if (!round.week || round.category === "cup" || round.category === "leisure") return [];
  const now = new Set(round.matches.map((m) => m.team));
  const seen = new Map<string, { first: string; last: string }>();
  for (const r of rounds.filter((x) => x.category === round.category)) {
    for (const m of r.matches) {
      if (!m.team) continue;
      const s = seen.get(m.team);
      seen.set(m.team, { first: !s || r.main < s.first ? r.main : s.first, last: !s || r.main > s.last ? r.main : s.last });
    }
  }
  return [...seen].filter(([team, s]) => !now.has(team) && s.first < round.main && s.last > round.main).map(([team]) => team).sort();
}

// The week to show: the one asked for, the one with a match on the given day, or the first that is not over.
export function pickRound(rounds: Round[], today: string, key?: string, date?: string): Round | undefined {
  const asked = rounds.find((r) => r.key === key);
  if (asked) return asked;
  if (date) {
    const monday = mondayOf(date);
    const on = rounds.find((r) => r.matches.some((m) => m.date === date))
      ?? rounds.find((r) => r.matches.some((m) => mondayOf(m.date) === monday));
    if (on) return on;
  }
  // A moved match does not keep an old week open.
  const open = (r: Round) => mondayOf(r.main) >= mondayOf(today) && r.matches.some((m) => m.date >= today);
  const main = rounds.filter((r) => r.category === rounds[0].category);
  return main.find(open) ?? rounds.find(open) ?? main[main.length - 1];
}

// Somebody with two functions in the board is one person in a list to choose from.
export function uniquePeople<T extends { user_id: string }>(rows: T[]) {
  return [...new Map(rows.map((r) => [r.user_id, r])).values()];
}
