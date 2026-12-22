import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { listTabtTournaments, type TabtListItem } from "@/lib/tournament/tabt.ts";
import { TournamentFlash, WIDE } from "./flash";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTournament } from "./actions";
import { createRanking } from "./ranking-actions";

// Tournament program: the tournaments of the club, province, wing or federation you organise for (admin: all).
export default async function TournamentsPage({ searchParams }: PageProps<"/tournaments">) {
  const sp = await searchParams;
  const t = await getTranslations("tournaments");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: orgRows }, { data: tournaments }] = await Promise.all([
    supabase.rpc("my_tournament_orgs"),
    supabase.from("tournament").select("id, name, date_from, venue, org_type, org_id").order("date_from", { ascending: false }),
  ]);
  const orgs = ((orgRows ?? []) as { org_type: string; id: string; name: string }[]).map((o) => [`${o.org_type}:${o.id}`, o.name] as const);
  const orgName = new Map(orgs);

  // Tournaments on the VTTL site, from a week ago on. If VTTL does not answer, a tournament can still be made by hand.
  let vttl: TabtListItem[] = [];
  let vttlDown = false;
  if (orgs.length) {
    try {
      const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
      vttl = (await listTabtTournaments()).filter((x) => !x.date_from || x.date_from >= since)
        .sort((a, b) => (a.date_from ?? "").localeCompare(b.date_from ?? ""));
    } catch {
      vttlDown = true;
    }
  }
  const date = (d: string | null) => (d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "medium" }) : "");

  return (
    <div className={`${WIDE} flex flex-col gap-4`}>
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <TournamentFlash sp={sp} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">

      <section className="card flex flex-col gap-2">
        <h2>{t("list")}</h2>
        {tournaments?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {tournaments.map((x) => (
              <li key={x.id}>
                <Link href={`/tournaments/${x.id}`} className="flex flex-wrap justify-between gap-2 py-2 hover:text-brand">
                  <span className="font-medium">{x.name}</span>
                  <span className="text-sm text-slate-500">
                    {[date(x.date_from), x.venue, orgName.get(`${x.org_type}:${x.org_id}`)].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("none")}</p>
        )}
      </section>

      {orgs.length > 0 ? (
        <section className="card flex flex-col gap-3">
          <h2>{t("new")}</h2>
          <form action={createTournament} className="flex flex-col gap-2">
            {orgs.length > 1 ? (
              <label className="flex flex-col gap-1 text-sm">
                {t("club")}
                <select name="org" className="input" required>
                  {orgs.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="org" value={orgs[0][0]} />
            )}
            <label className="flex flex-col gap-1 text-sm">
              {t("fromVttl")}
              <select name="tabt_id" className="input" defaultValue="">
                <option value="">{t("notOnVttl")}</option>
                {vttl.map((x) => (
                  <option key={x.tabt_id} value={x.tabt_id}>
                    {[date(x.date_from), x.name, x.venue].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </label>
            {vttlDown && <p className="text-xs text-amber-700">{t("vttlDown")}</p>}
            <p className="text-xs text-slate-500">{t("byHandHelp")}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <input name="name" placeholder={t("name")} aria-label={t("name")} className="input" />
              <input name="date_from" type="date" aria-label={t("date")} className="input" />
              <input name="venue" placeholder={t("venue")} aria-label={t("venue")} className="input" />
            </div>
            <button className="btn-primary self-start">{t("create")}</button>
          </form>
        </section>
      ) : (
        <p className="text-sm text-slate-600">{t("noRole")}</p>
      )}
      {orgs.length > 0 && <Rankings supabase={supabase} orgs={orgs} />}
      </div>
    </div>
  );
}

// Rankings over several tournaments of a season.
async function Rankings({ supabase, orgs }: { supabase: SupabaseClient; orgs: (readonly [string, string])[] }) {
  const t = await getTranslations("seasonRanking");
  const { data } = await supabase.from("tournament_ranking").select("id, name, org_type, org_id, tournament_ranking_tournament(count)").order("created_at", { ascending: false });
  const orgName = new Map(orgs);
  return (
    <section className="card flex flex-col gap-3">
      <h2>{t("title")}</h2>
      <p className="text-sm text-slate-600">{t("intro")}</p>
      {!!data?.length && (
        <ul className="flex flex-col divide-y divide-slate-100">
          {data.map((r) => (
            <li key={r.id}>
              <Link href={`/tournaments/rankings/${r.id}`} className="flex flex-wrap justify-between gap-2 py-2 hover:text-brand">
                <span className="font-medium">{r.name}</span>
                <span className="text-sm text-slate-500">
                  {[t("tournaments", { count: (r.tournament_ranking_tournament as unknown as { count: number }[])[0]?.count ?? 0 }), orgs.length > 1 && orgName.get(`${r.org_type}:${r.org_id}`)].filter(Boolean).join(" · ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <form action={createRanking} className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        {orgs.length > 1 ? (
          <select name="owner" className="input w-full" aria-label={t("organiser")}>{orgs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        ) : (
          <input type="hidden" name="owner" value={orgs[0][0]} />
        )}
        <input name="name" required maxLength={120} placeholder={t("namePlaceholder")} aria-label={t("name")} className="input min-w-48 flex-1" />
        <button className="btn-secondary">{t("create")}</button>
      </form>
    </section>
  );
}
