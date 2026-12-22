// Shared helpers for the club section: organisations (club, wing, federation) and the
// interclub lineup warnings ("only obvious errors", as Nico asked).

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

export type BoardMatch = {
  id: string;
  date: string;
  time: string | null;
  week: string | null;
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
  affiliated?: boolean;
  number?: string | null; // TabT member number
  teams: string[];
  weekdays: number[];
  absences: { from: string; to: string }[];
  availability: Record<string, "yes" | "maybe" | "no">;
  // Official interclub matches already played this season, per team name ("" = unknown team).
  played?: Record<string, number>;
};
export type InterclubBoard = { matches: BoardMatch[]; players: BoardPlayer[] };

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
  | { kind: "double"; player: string; other: string };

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

// Two matches of the same competition week or the same day: a player can only play one of them.
export function sameRound(a: BoardMatch, b: BoardMatch) {
  return (!!a.week && a.week === b.week) || a.date === b.date;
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
    for (const o of board.matches) {
      if (o.id === m.id) continue;
      if (sameRound(o, m) && o.lineup.some((x) => x.player === l.player)) {
        out.push({ kind: "double", player: name, other: o.team ?? "" });
      }
    }
  }
  return out;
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
