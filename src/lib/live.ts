// Live matches: shared types and helpers for the LIVE screens.

export type LiveEvent = {
  event_id: string;
  date: string;
  kind: "interclub" | "tournament";
  name: string;
  club_name: string;
  home_team: string | null;
  away_team: string | null;
  is_home: boolean | null;
  start_time: string | null;
  tabt_score: string | null;
  games_live: number;
  games_won: number;
  games_lost: number;
  following: boolean;
};

export type LiveGame = {
  id: string;
  event_id: string;
  player_id: string;
  opponent_name: string | null;
  table_no: number | null;
  best_of: number;
  sets: string[];
  sets_us: number;
  sets_them: number;
  cur_us: number;
  cur_them: number;
  status: "live" | "done";
  updated_at: string;
};

// Team score in home – away order (our wins and losses from the live games).
export function teamScore(e: Pick<LiveEvent, "is_home" | "games_won" | "games_lost">) {
  return e.is_home === false ? `${e.games_lost} – ${e.games_won}` : `${e.games_won} – ${e.games_lost}`;
}

export function hhmm(time: string | null) {
  return time ? time.slice(0, 5) : null;
}

// Same rule as public.live_score in the database: 11 points with 2 ahead wins a set.
export function scoreFromPoints(points: string, bestOf = 5) {
  const need = Math.floor(bestOf / 2) + 1;
  const sets: string[] = [];
  let us = 0;
  let them = 0;
  let setsUs = 0;
  let setsThem = 0;
  let finished = false;
  for (const c of points) {
    if (finished) break;
    if (c === "w") us++;
    else them++;
    if (Math.max(us, them) >= 11 && Math.abs(us - them) >= 2) {
      sets.push(`${us}-${them}`);
      if (us > them) setsUs++;
      else setsThem++;
      us = 0;
      them = 0;
      finished = setsUs >= need || setsThem >= need;
    }
  }
  return { sets, setsUs, setsThem, curUs: us, curThem: them, finished };
}

// A typed set score is valid when it ends a set: 11-x with x <= 9, or two ahead after 10-10.
export function validSet(us: number, them: number) {
  const hi = Math.max(us, them);
  const diff = Math.abs(us - them);
  return us >= 0 && them >= 0 && hi >= 11 && diff >= 2 && (hi === 11 || diff === 2);
}

export function brusselsToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

// "za 5 dec." for a match of an earlier day, nothing for today.
export function dayLabel(date: string, locale: string) {
  if (date === brusselsToday()) return null;
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}
