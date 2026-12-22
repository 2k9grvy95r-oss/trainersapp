import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { SeasonRankingTables } from "@/components/season-ranking";
import { siteUrl } from "@/lib/site";
import { requireUser } from "@/lib/supabase/server";
import type { RankingTable } from "@/lib/tournament/season-ranking.ts";
import { TournamentFlash } from "../../flash";
import { deleteRanking, saveRanking } from "../../ranking-actions";

// A ranking over several tournaments: which ones count, how many points, and the result.
export default async function RankingPage({ params, searchParams }: PageProps<"/tournaments/rankings/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { supabase } = await requireUser();
  const { data: r } = await supabase.from("tournament_ranking").select("*, tournament_ranking_tournament(tournament_id)").eq("id", id).maybeSingle();
  if (!r) notFound();
  const { data: all } = await supabase.from("tournament").select("id, name, date_from").eq("org_type", r.org_type).eq("org_id", r.org_id).order("date_from", { ascending: false }).limit(60);
  const chosen = new Set((r.tournament_ranking_tournament as { tournament_id: string }[]).map((x) => x.tournament_id));
  const list = all ?? [];
  const t = await getTranslations("seasonRanking");
  const format = await getFormatter();
  const url = `${await siteUrl()}/t/ranking/${r.public_token}`;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/tournaments" className="text-sm text-slate-500 hover:text-brand">← {t("back")}</Link>
        <h1 className="page-title">{r.name}</h1>
      </div>
      <TournamentFlash sp={sp} />
      <SeasonRankingTables standings={r.standings as RankingTable[]} tournaments={list.filter((x) => chosen.has(x.id)).map((x) => ({ id: x.id, name: x.name, date: x.date_from })).reverse()} />
      <section className="card flex flex-col gap-1 text-sm">
        <h2>{t("share")}</h2>
        <p className="text-slate-600">{t("shareHelp")}</p>
        <a href={url} target="_blank" rel="noreferrer" className="break-all font-semibold text-brand hover:underline">{url}</a>
      </section>
      <details className="card" open={!chosen.size}>
        <summary className="cursor-pointer font-bold">{t("settings")}</summary>
        <form action={saveRanking} className="mt-3 flex flex-col gap-3 text-sm">
          <input type="hidden" name="ranking_id" value={id} />
          <label className="flex flex-col gap-1">{t("name")}<input name="name" required maxLength={120} defaultValue={r.name} className="input" /></label>
          <fieldset className="flex flex-col gap-1">
            <legend className="font-semibold">{t("which")}</legend>
            {list.length ? list.map((x) => (
              <label key={x.id} className="flex items-center gap-2 py-0.5">
                <input type="hidden" name="shown" value={x.id} />
                <input type="checkbox" name="tournaments" value={x.id} defaultChecked={chosen.has(x.id)} />
                <span>{x.name}{x.date_from && <span className="text-slate-500"> · {format.dateTime(new Date(`${x.date_from}T12:00:00Z`), { dateStyle: "medium" })}</span>}</span>
              </label>
            )) : <p className="text-slate-600">{t("noTournaments")}</p>}
          </fieldset>
          <label className="flex flex-col gap-1">
            {t("split")}
            <select name="per_series" defaultValue={r.per_series ? "1" : "0"} className="input">
              <option value="1">{t("splitSeries")}</option>
              <option value="0">{t("splitNone")}</option>
            </select>
            <span className="text-xs text-slate-500">{t("splitHelp")}</span>
          </label>
          <label className="flex flex-col gap-1">{t("best")}<input name="best" type="number" min={1} max={50} defaultValue={r.best} className="input w-24" /></label>
          <label className="flex flex-col gap-1">
            {t("scheme")}
            <select name="scheme" defaultValue={r.points ? "own" : "table"} className="input">
              <option value="table">{t("schemeTable")}</option>
              <option value="own">{t("schemeOwn")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {t("ownPoints")}
            <input name="points" defaultValue={(r.points as number[] | null)?.join(", ") ?? ""} placeholder="25, 20, 16, 13, 10" className="input" />
            <span className="text-xs text-slate-500">{t("ownPointsHelp")}</span>
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
        <form action={deleteRanking} data-confirm className="mt-4 border-t border-slate-100 pt-3">
          <input type="hidden" name="ranking_id" value={id} />
          <button className="text-sm font-semibold text-red-700 hover:underline">{t("delete")}</button>
        </form>
      </details>
    </div>
  );
}
