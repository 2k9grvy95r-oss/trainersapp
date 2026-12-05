import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { getCurrentContext } from "@/lib/context";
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

// Interclub and tournament days: upcoming first, then the recent past.
export default async function MatchesPage({ searchParams }: PageProps<"/matches">) {
  const { msg } = await searchParams;
  const t = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const [{ data: events }, { data: clubs }] = await Promise.all([supabase.rpc("my_events"), supabase.rpc("my_event_clubs")]);
  const list = (events ?? []) as EventRow[];
  // Only the profile chosen in the switcher counts.
  const { current } = await getCurrentContext(supabase, user!.id);
  const tt = await getTranslations("tactics");
  const contexts = current ? [current] : [];
  const reportClub = contexts.find((c) => c.scope_type === "club" && c.scope_id && ["club_manager", "head_trainer", "coach", "trainer"].includes(c.role));
  const today = brusselsToday();
  const upcoming = list.filter((e) => e.date >= today).reverse();
  const past = list.filter((e) => e.date < today);

  const row = (e: EventRow) => (
    <li key={e.id}>
      <Link href={`/matches/${e.id}`} className="card flex items-center gap-3">
        <span className={`date-tile ${e.date >= today ? "bg-teal-50 text-brand" : ""}`}>
          <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(new Date(`${e.date}T12:00:00Z`), { month: "short" })}</span>
          <span className="text-xl font-black">{Number(e.date.slice(8, 10))}</span>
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
          {current && !["player", "parent", "sparring"].includes(current.role) && (
            <Link href="/tactics" className="btn-secondary">
              {tt("title")}
            </Link>
          )}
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
      {past.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("past")}</h2>
          <ul className="flex flex-col gap-2">{past.map(row)}</ul>
        </section>
      )}
    </div>
  );
}
