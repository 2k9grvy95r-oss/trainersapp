// Shape of public.player_match_stats, shared by the dashboard card and the statistics page.
export type WL = { played: number; won: number };
export type MatchStats = {
  period: { from: string; to: string };
  own_ranking: string | null;
  played: number;
  won: number;
  sets_won: number;
  sets_lost: number;
  close_sets: number;
  close_won: number;
  deciding: WL;
  scores: { score: string; won: boolean; count: number }[];
  per_ranking: ({ ranking: string } & WL)[];
  strength: { stronger: WL; equal: WL; weaker: WL } | null;
  home_away: { home: WL; away: WL } | null;
  per_kind: ({ kind: string } & WL)[];
  per_month: ({ month: string } & WL)[];
  best_wins: { opponent: string | null; ranking: string | null; date: string; event_id: string; sets: string[] }[];
  opponents: ({ opponent: string; ranking: string | null } & WL)[];
};

export const winPct = (x: WL | null | undefined) => (x && x.played ? Math.round((100 * x.won) / x.played) : null);

// Standard best-of-five scores first (3-0 .. 0-3), then any other score that occurs (e.g. 2-1).
export function scoreRows(s: MatchStats) {
  const std: [string, boolean][] = [["3-0", true], ["3-1", true], ["3-2", true], ["2-3", false], ["1-3", false], ["0-3", false]];
  const count = (score: string, won: boolean) => s.scores.filter((x) => x.score === score && x.won === won).reduce((n, x) => n + x.count, 0);
  const rows = std.map(([score, won]) => ({ score, won, count: count(score, won) }));
  const extra = s.scores.filter((x) => !std.some(([sc, w]) => sc === x.score && w === x.won));
  return [...rows, ...extra];
}
