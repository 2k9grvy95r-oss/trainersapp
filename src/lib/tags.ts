// Match tagging: per point the last stroke of our player and what happened.
// Same lists and rule as public.match_point and public.tag_is_work_point in the database.

export const STROKES = [
  "serve",
  "return",
  "push",
  "flip",
  "short",
  "topspin_fh",
  "topspin_bh",
  "block",
  "counter",
  "smash",
  "defense",
  "other",
] as const;
export type Stroke = (typeof STROKES)[number];

export const OUTCOMES = ["won", "error_net", "error_out", "lost"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type TagPoint = { seq: number; set_no: number; stroke: Stroke; outcome: Outcome; video_sec: number | null };
export type StrokeStat = { stroke: string; played: number; errors: number; won: number; lost: number; work_point: boolean };

export const isError = (o: string) => o === "error_net" || o === "error_out";
export const isWorkPoint = (played: number, errors: number) => played >= 5 && errors / played > 0.3;

// Per stroke, worst error rate first.
export function strokeStats(points: Pick<TagPoint, "stroke" | "outcome">[]): StrokeStat[] {
  const map = new Map<string, StrokeStat>();
  for (const p of points) {
    if (p.stroke === "other") continue;
    const s = map.get(p.stroke) ?? { stroke: p.stroke, played: 0, errors: 0, won: 0, lost: 0, work_point: false };
    s.played++;
    if (isError(p.outcome)) s.errors++;
    else if (p.outcome === "won") s.won++;
    else s.lost++;
    map.set(p.stroke, s);
  }
  return [...map.values()]
    .map((s) => ({ ...s, work_point: isWorkPoint(s.played, s.errors) }))
    .sort((a, b) => b.errors / b.played - a.errors / a.played || b.played - a.played);
}

// Score per set from the tagged points (our player first). A point "won" is ours,
// every other outcome goes to the opponent.
export function setScores(points: Pick<TagPoint, "set_no" | "outcome">[]) {
  const sets = new Map<number, [number, number]>();
  for (const p of points) {
    const s = sets.get(p.set_no) ?? [0, 0];
    if (p.outcome === "won") s[0]++;
    else s[1]++;
    sets.set(p.set_no, s);
  }
  return sets;
}

export const setFinished = ([a, b]: [number, number]) => (a >= 11 || b >= 11) && Math.abs(a - b) >= 2;

// Who serves the next point: two serves each, one each from 10-10; the first server
// of a set alternates per set.
export function nextServerIsUs(firstServerUs: boolean, setNo: number, score: [number, number]) {
  const startUs = setNo % 2 === 1 ? firstServerUs : !firstServerUs;
  const played = score[0] + score[1];
  const turns = played >= 20 ? 10 + (played - 20) : Math.floor(played / 2);
  return turns % 2 === 0 ? startUs : !startUs;
}

export function formatVideoTime(sec: number | null) {
  if (sec == null) return "";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
