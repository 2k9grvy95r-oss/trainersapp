import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext, hasTask } from "@/lib/context";
import { MATCH_ASPECTS } from "@/lib/matches";
import { readPeriod } from "@/lib/period";
import { PeriodForm } from "@/components/period-form";
import { ReportPrintButton } from "@/components/report-print-button";
import { logReportPrintOf } from "../../report-actions";

type Overview = {
  period: { from: string; to: string };
  kinds: { kind: string; events: number; played: number; won: number }[];
  divisions: { division: string; events: number; played: number; won: number }[];
  players: { id: string; name: string; ranking: string | null; played: number; won: number; pct: number | null; aspects: Record<string, number> | null }[];
  events: { id: string; date: string; name: string; kind: string; score: string | null; division: string | null; played: number; won: number; rated: number }[];
};

const STAFF = ["club_manager", "head_trainer", "coach", "trainer"];
const pct = (won: number, played: number) => (played ? `${Math.round((100 * won) / played)}%` : "–");

// Seizoensoverzicht interclub en tornooien van een club: ploegen (per afdeling), spelers
// met winstpercentage en gemiddelde coachsterren, en alle wedstrijddagen.
export default async function InterclubReportPage({ searchParams }: PageProps<"/matches/report">) {
  const sp = await searchParams;
  const period = readPeriod(sp);
  const t = await getTranslations("interclubReport");
  const tm = await getTranslations("matches");
  const tr = await getTranslations("report");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  // Only the profile chosen in the switcher counts.
  const { current } = await getCurrentContext(supabase, user!.id);
  const contexts = current ? [current] : [];
  const clubs = [...new Map(contexts.filter((c) => c.scope_type === "club" && c.scope_id && hasTask(c, STAFF)).map((c) => [c.scope_id!, c.scope_name])).entries()];
  const clubId = typeof sp.club === "string" ? sp.club : clubs[0]?.[0];
  if (!clubId) notFound();
  const [{ data, error }, { data: club }, { data: me }] = await Promise.all([
    supabase.rpc("interclub_overview", { p_club: clubId, p_from: period.from, p_to: period.to }),
    supabase.from("club").select("name").eq("id", clubId).maybeSingle(),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  if (error || !data) notFound();
  const r = data as Overview;
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const short = (d: string) => format.dateTime(new Date(d), { day: "numeric", month: "short" });
  const played = r.kinds.reduce((s, k) => s + k.played, 0);
  const won = r.kinds.reduce((s, k) => s + k.won, 0);

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/matches" className="text-sm text-brand hover:underline print:hidden">
            ← {tm("title")}
          </Link>
          <h1 className="page-title">
            {t("title")}: {club?.name}
          </h1>
          <p className="text-sm text-slate-600">
            {date(r.period.from)} – {date(r.period.to)}
          </p>
        </div>
        <ReportPrintButton log={logReportPrintOf.bind(null, "club", clubId)} label={tr("pdf")} />
      </div>
      {clubs.length > 1 && (
        <nav className="flex flex-wrap gap-2 text-sm print:hidden">
          {clubs.map(([id, name]) => (
            <Link key={id} href={`/matches/report?club=${id}&p=${period.key}&from=${period.from}&to=${period.to}`}
              className={`rounded-full px-3 py-1 ${id === clubId ? "bg-brand text-white" : "bg-slate-100"}`}>
              {name}
            </Link>
          ))}
        </nav>
      )}
      <PeriodForm period={period} hidden={{ club: clubId }} />

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [t("days"), String(r.events.length)],
          [t("games"), String(played)],
          [t("won"), String(won)],
          [t("winPct"), pct(won, played)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
          </div>
        ))}
      </section>

      {r.divisions.length > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{t("teams")}</h2>
          <ul className="text-sm">
            {r.divisions.map((d) => (
              <li key={d.division}>
                <strong>{d.division}</strong>: {t("teamLine", { events: d.events, won: d.won, played: d.played })} ({pct(d.won, d.played)})
              </li>
            ))}
          </ul>
          {r.kinds.filter((k) => k.kind !== "interclub").map((k) => (
            <p key={k.kind} className="text-sm">
              <strong>{tm(`kind.${k.kind}`)}</strong>: {t("teamLine", { events: k.events, won: k.won, played: k.played })}
            </p>
          ))}
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("players")}</h2>
        {r.players.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1">{t("player")}</th>
                  <th className="py-1 pl-3 text-right">{t("result")}</th>
                  <th className="py-1 pl-3 text-right">%</th>
                  {MATCH_ASPECTS.map((a) => (
                    <th key={a} className="py-1 pl-3 text-right" title={tm(`aspect.${a}`)}>
                      {tm(`aspect.${a}`).slice(0, 4)}.
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.players.map((p) => (
                  <tr key={p.id} className="border-t border-slate-100">
                    <td className="py-1">
                      <Link href={`/players/${p.id}/report?p=${period.key}&from=${period.from}&to=${period.to}`} className="hover:text-brand">
                        {p.name}
                      </Link>{" "}
                      <span className="font-mono text-xs text-slate-500">{p.ranking}</span>
                    </td>
                    <td className="py-1 pl-3 text-right">
                      {p.won}/{p.played}
                    </td>
                    <td className="py-1 pl-3 text-right font-semibold">{p.pct == null ? "–" : `${p.pct}%`}</td>
                    {MATCH_ASPECTS.map((a) => (
                      <td key={a} className="py-1 pl-3 text-right">
                        {p.aspects?.[a] != null ? Number(p.aspects[a]).toFixed(1) : ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-slate-500">{t("starsHelp")}</p>
          </div>
        ) : (
          <p className="text-sm text-slate-600">{tr("noMatches")}</p>
        )}
      </section>

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("matchDays")}</h2>
        <ul className="flex flex-col divide-y divide-slate-100 text-sm">
          {r.events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
              <Link href={`/matches/${e.id}/report`} className="hover:text-brand">
                {short(e.date)} · {e.name}
              </Link>
              <span className="text-slate-600">
                {e.score ? <strong className="text-slate-900">{e.score} · </strong> : null}
                {t("dayLine", { won: e.won, played: e.played, rated: e.rated })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-slate-500">
        {tr("footer", { name: me?.full_name || me?.email || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}
