import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { getCurrentContext, hasTask } from "@/lib/context";
import { flag } from "@/lib/countries";
import { brusselsToday } from "@/lib/live";

type EventRow = {
  id: string;
  kind: "interclub" | "tournament" | "abroad";
  name: string;
  date: string;
  location: string | null;
  club_name: string;
  player_count: number;
  match_count: number;
  can_edit: boolean;
  from_tabt: boolean;
  home_team: string | null;
  away_team: string | null;
  score: string | null;
  rated_count: number;
  country: string | null;
  level: string | null;
  age_category: string | null;
};

// How many coming and how many past match days show at first.
const FIRST = 30;

// Interclub and tournament days: upcoming first, then the recent past.
export default async function MatchesPage({ searchParams }: PageProps<"/matches">) {
  const { msg, all } = await searchParams;
  const t = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const [{ data: events }, { data: clubs }] = await Promise.all([supabase.rpc("my_events"), supabase.rpc("my_event_clubs")]);
  const list = (events ?? []) as EventRow[];
  // Only the profile chosen in the switcher counts.
  const { current } = await getCurrentContext(supabase, user!.id);
  const tt = await getTranslations("tactics");
  const ti = await getTranslations("interclub");
  const tc = await getTranslations("competitionExtra");
  const contexts = current ? [current] : [];
  const reportClub = contexts.find((c) => c.scope_type === "club" && c.scope_id && hasTask(c, ["club_manager", "head_trainer", "coach", "trainer"]));
  const today = brusselsToday();
  // A club with many teams has hundreds of match days: first the nearest ones, the rest on request.
  const allUpcoming = list.filter((e) => e.date >= today).reverse();
  const allPast = list.filter((e) => e.date < today);
  const upcoming = all ? allUpcoming : allUpcoming.slice(0, FIRST);
  const past = all ? allPast : allPast.slice(0, FIRST);
  const hidden = list.length - upcoming.length - past.length;
  // Seasons run from 1 July to 30 June: the past list is split per season, so the same
  // day of two seasons (5 Dec 2025 and 5 Dec 2026) is never mixed up.
  const seasonOf = (d: string) => {
    const y = Number(d.slice(0, 4));
    return Number(d.slice(5, 7)) >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
  };
  const pastSeasons = [...new Set(past.map((e) => seasonOf(e.date)))];
  const currentSeason = seasonOf(today);

  const row = (e: EventRow) => (
    <li key={e.id}>
      <Link href={`/matches/${e.id}`} className="card flex items-center gap-3">
        <span className={`date-tile ${e.date >= today ? "bg-teal-50 text-brand" : ""}`}>
          <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(new Date(`${e.date}T12:00:00Z`), { month: "short" })}</span>
          <span className="text-xl font-black">{Number(e.date.slice(8, 10))}</span>
          {e.date.slice(0, 4) !== today.slice(0, 4) ? (
            <span className="font-mono text-[10px] opacity-70">{e.date.slice(0, 4)}</span>
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="font-bold">
            {e.country ? `${flag(e.country)} ` : ""}
            {e.name}
            {e.from_tabt && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-normal text-slate-600">TabT</span>}
          </span>
          <span className="block text-sm text-slate-500">
            {t(`kind.${e.kind}`)}
            {e.level ? ` · ${t(`level.${e.level}`)}` : ""}
            {e.age_category ? ` · ${e.age_category}` : ""}
            {e.location ? ` · ${e.location}` : ""} · {e.club_name}
          </span>
          <span className="block text-xs text-slate-400">
            {t("counts", { players: e.player_count, matches: e.match_count })}
            {e.rated_count > 0 ? <span className="text-amber-600"> · ★ {t("ratedCount", { count: e.rated_count })}</span> : null}
          </span>
        </span>
        {e.from_tabt && e.score ? (
          <span className="shrink-0 rounded-lg bg-ink px-2 py-0.5 text-base font-extrabold text-white">{e.score}</span>
        ) : null}
      </Link>
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">{t("title")}</h1>
        <div className="flex flex-wrap gap-2">
          {current && !["player", "parent"].includes(current.hat) && (
            <Link href="/tactics" className="btn-secondary">
              {tt("title")}
            </Link>
          )}
          <Link href="/matches/standings" className="btn-secondary">
            {tc("standings")}
          </Link>
          <Link href="/matches/handicap" className="btn-secondary">
            {ti("handicapTitle")}
          </Link>
          {reportClub && (
            <Link href={`/matches/report?club=${reportClub.scope_id}`} className="btn-secondary">
              {t("seasonReport")}
            </Link>
          )}
          {(clubs ?? []).length > 0 && (
            <Link href="/matches/new" className="btn-primary">
              {t("new")}
            </Link>
          )}
        </div>
      </div>
      <Flash msg={msg} />
      <p className="text-sm text-slate-500">{t("intro")}</p>
      {!list.length && <p className="card text-slate-600">{t("none")}</p>}
      {upcoming.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("upcoming")}</h2>
          <ul className="flex flex-col gap-2">{upcoming.map(row)}</ul>
        </section>
      )}
      {pastSeasons.map((season, i) => (
        <section key={season} className="flex flex-col gap-2">
          <h2 className="section-title">
            {i === 0 && season === currentSeason ? t("past") : `${t("past")} · ${t("season", { name: season })}`}
          </h2>
          <ul className="flex flex-col gap-2">{past.filter((e) => seasonOf(e.date) === season).map(row)}</ul>
        </section>
      ))}
      {hidden > 0 && (
        <Link href="/matches?all=1" className="btn-secondary self-center">
          {t("showAll", { count: list.length })}
        </Link>
      )}
    </div>
  );
}
