import { getTranslations } from "next-intl/server";
import type { RankingTable } from "@/lib/tournament/season-ranking.ts";

/** The tables of a ranking over several tournaments: total, and the points per tournament. */
export async function SeasonRankingTables({ standings, tournaments }: {
  standings: RankingTable[]; tournaments: { id: string; name: string; date: string | null }[];
}) {
  const t = await getTranslations("seasonRanking");
  if (!standings.some((s) => s.rows.length)) return <p className="card text-sm text-slate-600">{t("empty")}</p>;
  return (
    <>
      {standings.map((s) => {
        const played = tournaments.filter((x) => s.rows.some((r) => r.results[x.id]));
        return (
          <section key={s.series} className="card flex flex-col gap-2">
            {s.series && <h2>{s.series}</h2>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="w-8 pr-2">#</th><th>{t("player")}</th>
                    {played.map((x) => <th key={x.id} className="px-2 text-right" title={x.name}>{x.date ? `${Number(x.date.slice(8, 10))}/${Number(x.date.slice(5, 7))}` : x.name.slice(0, 8)}</th>)}
                    <th className="pl-2 text-right">{t("total")}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="py-1.5">{r.place}</td>
                      <td><span className="font-medium">{r.name}</span><span className="block text-xs text-slate-500">{r.club}</span></td>
                      {played.map((x) => (
                        <td key={x.id} className="px-2 text-right tabular-nums text-slate-600" title={r.results[x.id] ? t("placed", { place: r.results[x.id].place }) : undefined}>
                          {r.results[x.id]?.points ?? "–"}
                        </td>
                      ))}
                      <td className="pl-2 text-right font-bold tabular-nums">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
