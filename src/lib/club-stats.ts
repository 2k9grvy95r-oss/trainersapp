// Shape of public.club_statistics, shared by the page and the Excel export.
// The database decides per role which names are in it (Nico, 2026-12-05).
export type WLx = { played: number; won: number };
export type ClubStats = {
  level: "full" | "trainer" | "coach" | "region" | "member";
  period: { from: string; to: string };
  club: string;
  averages_hidden: boolean;
  members: {
    players: number;
    new: number;
    with_login: number;
    active: number;
    left_handed: number;
    no_birth_date: number;
    ages: { group: string; count: number }[];
    rankings: { letter: string; count: number }[];
  };
  training: {
    given: number;
    cancelled: number;
    attendance: number | null;
    me_attendance: number | null;
    per_month: { month: string; pct: number | null; count: number }[];
    per_group: { name: string; pct: number | null; players: number }[];
    themes: { code: string; name_nl: string; name_fr: string | null; name_en: string | null; minutes: number }[];
    exercises: { id: string; number: number | null; variant: string | null; title: string; used: number; avg: number | null }[];
    players: { id: string; name: string; me: boolean; pct: number | null; total: number; avg: number | null }[];
  };
  interclub: {
    games: number;
    won: number;
    teams: { team: string; division: string | null; won: number; drawn: number; lost: number }[];
    scores: { score: string; won: boolean; count: number }[];
    per_ranking: { ranking: string; played: number; won: number }[];
    home: WLx;
    away: WLx;
    players: { id: string; name: string; me: boolean; ranking: string | null; played: number; won: number }[];
  };
  tournaments: {
    events: number;
    participants: number;
    games: number;
    won: number;
    countries: { country: string; events: number }[];
    placings: { player: string; me: boolean; event: string; date: string; event_id: string; country: string | null; result: string }[];
  };
  rankings: {
    season: number;
    up: number;
    down: number;
    same: number;
    distribution: { letter: string; now: number; before: number }[];
    movers: { name: string; me: boolean; from: string; to: string; steps: number }[];
  };
  development: {
    technique: number | null;
    aspects: Record<string, number> | null;
    me_technique: number | null;
    goals: { open: number; achieved: number; dropped: number };
    work_points: { stroke: string; points: number; errors: number }[];
  };
  trainers: { name: string; given: number; rated: number; attendance: number | null }[] | null;
  live: { games: number; followers: number };
};

export const STATS_PARTS = ["members", "training", "interclub", "tournaments", "rankings", "development", "trainers", "live"] as const;
export type StatsPart = (typeof STATS_PARTS)[number];

export const pctOf = (won: number, played: number) => (played ? Math.round((100 * won) / played) : null);
