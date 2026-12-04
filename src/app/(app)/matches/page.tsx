import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { getContexts } from "@/lib/context";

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
};

// Interclub and tournament days: upcoming first, then the recent past.
export default async function MatchesPage({ searchParams }: PageProps<"/matches">) {
  const { msg } = await searchParams;
  const t = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const [{ data: events }, { data: clubs }] = await Promise.all([supabase.rpc("my_events"), supabase.rpc("my_event_clubs")]);
  const list = (events ?? []) as EventRow[];
  const contexts = await getContexts(supabase);
  const reportClub = contexts.find((c) => c.scope_type === "club" && c.scope_id && ["club_manager", "head_trainer", "coach", "trainer"].includes(c.role));
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = list.filter((e) => e.date >= today).reverse();
  const past = list.filter((e) => e.date < today);

  const row = (e: EventRow) => (
    <li key={e.id}>
      <Link href={`/matches/${e.id}`} className="card flex items-center justify-between gap-2 hover:border-brand">
        <span>
          <span className="font-medium">
            {e.name}
            {e.from_tabt && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-normal text-slate-600">TabT</span>}
          </span>
          <span className="block text-sm text-slate-600">
            {t(`kind.${e.kind}`)} · {format.dateTime(new Date(e.date), { dateStyle: "medium" })}
            {e.location ? ` · ${e.location}` : ""} · {e.club_name}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs text-slate-500">
          {e.from_tabt && e.score ? <span className="block text-base font-bold text-slate-900">{e.score}</span> : null}
          {t("counts", { players: e.player_count, matches: e.match_count })}
          {e.rated_count > 0 ? <span className="block text-amber-600">★ {t("ratedCount", { count: e.rated_count })}</span> : null}
        </span>
      </Link>
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <div className="flex flex-wrap gap-2">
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
      <p className="text-sm text-slate-600">{t("intro")}</p>
      {!list.length && <p className="card text-slate-600">{t("none")}</p>}
      {upcoming.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("upcoming")}</h2>
          <ul className="flex flex-col gap-2">{upcoming.map(row)}</ul>
        </section>
      )}
      {past.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("past")}</h2>
          <ul className="flex flex-col gap-2">{past.map(row)}</ul>
        </section>
      )}
    </div>
  );
}
