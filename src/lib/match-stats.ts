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
  per_ranking: ({ ranking: string } & WL)[];
  strength: { stronger: WL; equal: WL; weaker: WL } | null;
  home_away: { home: WL; away: WL } | null;
  per_kind: ({ kind: string } & WL)[];
  per_month: ({ month: string } & WL)[];
  best_wins: { opponent: string | null; ranking: string | null; date: string; event_id: string; sets: string[] }[];
  opponents: ({ opponent: string; ranking: string | null } & WL)[];
};

export const winPct = (x: WL | null | undefined) => (x && x.played ? Math.round((100 * x.won) / x.played) : null);
