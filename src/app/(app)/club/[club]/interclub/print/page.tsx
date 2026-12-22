import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { pickRound, seasonRounds, type SeasonMatch } from "@/lib/club";
import { loadSheets } from "@/lib/interclub-sheets";
import { dayDate, todayBrussels } from "@/lib/volunteer";

// The lineups of one competition week on paper (A4), to hang up in the hall. The interclubleider also gets the
// drafts and the member numbers for the match sheet; other members get what is published.
export default async function InterclubPrintPage({ params, searchParams }: PageProps<"/club/[club]/interclub/print">) {
  const { club } = await params;
  const sp = await searchParams;
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: manage }, { data: seasonMatches }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.rpc("interclub_season_matches", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const round = pickRound(seasonRounds((seasonMatches ?? []) as SeasonMatch[]), todayBrussels(), typeof sp.round === "string" ? sp.round : undefined);
  const sheets = round ? await loadSheets(supabase, club, round, !!manage) : [];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4 print:gap-2">
      <div>
        <h1 className="page-title">{t("printTitle")}</h1>
        <p className="page-sub">{clubRow.name}{round && <> · {t(`category_${round.category}`)}{round.week && <> · {t("round", { n: round.week.replace(/^0+(?=\d)/, "") })}</>} · {day(round.from)}{round.to !== round.from && ` – ${day(round.to)}`}</>}</p>
      </div>
      <div className="flex flex-col gap-3 print:hidden">
        <TabBack href={`/club/${club}/interclub?tab=week${round ? `&round=${encodeURIComponent(round.key)}` : ""}`} label={t("title")} tab={null} />
        {manage && <p className="text-xs text-slate-500">{t("printHelp")}</p>}
        {sheets.length > 0 && <div><PrintButton label={t("print")} /></div>}
      </div>

      {sheets.length === 0 && <p className="card text-sm text-slate-600">{t(manage ? "noMatches" : "noPublished")}</p>}
      <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-2 print:gap-2">
        {sheets.map((m) => (
          <section key={m.id} className="card flex flex-col gap-1 text-sm break-inside-avoid print:border print:border-slate-400 print:p-2 print:shadow-none">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{m.team} – {m.opponent}</h2>
              {m.draft && <span className="chip shrink-0 text-xs">{t("draft")}</span>}
            </div>
            <div className="text-xs text-slate-600">
              {day(m.date)} {m.time ?? ""} · {m.is_home ? t("home") : t("away")}{m.division ? ` · ${m.division}` : ""}
            </div>
            {m.players.length ? (
              <table className="mt-1 w-full">
                <tbody>
                  {m.players.map((p) => (
                    <tr key={p.position} className="border-t border-slate-200">
                      <td className="w-6 py-0.5 text-slate-500">{p.position}.</td>
                      <td className={p.status === "no" ? "line-through" : ""}>{p.name}{p.ranking ? ` (${p.ranking})` : ""}</td>
                      <td className="text-right tabular-nums text-slate-600">{p.number}</td>
                      <td className="w-6 text-right">{p.status === "yes" ? "✓" : p.status === "no" ? "✗" : "…"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-slate-500">{t("noLineupYet")}</p>
            )}
            {m.captain && <p className="text-xs text-slate-600">{t("captain")}: {m.captain}</p>}
            {m.note && <p className="text-xs">{m.note}</p>}
          </section>
        ))}
      </div>
      {sheets.length > 0 && <p className="text-xs text-slate-500">{t("legend")}</p>}
    </div>
  );
}
