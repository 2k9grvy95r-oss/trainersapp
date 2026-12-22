import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { SeasonRankingTables } from "@/components/season-ranking";
import { createClient } from "@/lib/supabase/server";
import type { RankingTable } from "@/lib/tournament/season-ranking.ts";

export const metadata: Metadata = { title: "Klassement", robots: { index: false } };

type Data = {
  name: string; best: number; organiser: string | null; updated_at: string | null;
  tournaments: { id: string; name: string; date: string | null }[]; standings: RankingTable[];
};

// Public page (no login) of a ranking over several tournaments.
export default async function PublicRankingPage({ params }: PageProps<"/t/ranking/[token]">) {
  const { token } = await params;
  const t = await getTranslations("seasonRanking");
  const format = await getFormatter();
  const supabase = await createClient();
  const { data } = /^[0-9a-f]{16,64}$/.test(token) ? await supabase.rpc("tournament_ranking_public", { p_token: token }) : { data: null };
  const r = data as Data | null;
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <div>
        <h1 className="page-title">{r?.name ?? t("title")}</h1>
        {r && <p className="text-sm text-slate-600">{[r.organiser, t("bestOf", { count: r.best })].filter(Boolean).join(" · ")}</p>}
      </div>
      {!r ? <p className="card text-slate-700">{t("notFound")}</p> : <SeasonRankingTables standings={r.standings} tournaments={r.tournaments} />}
      {r?.updated_at && <p className="text-xs text-slate-500">{t("updated", { at: format.dateTime(new Date(r.updated_at), { dateStyle: "medium", timeStyle: "short" }) })}</p>}
    </main>
  );
}
