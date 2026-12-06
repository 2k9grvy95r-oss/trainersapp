import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { EXPORT_PARTS, type ClubReport } from "@/lib/club-report";
import { PeriodForm } from "@/components/period-form";
import { ReportPrintButton } from "@/components/report-print-button";
import { logReportPrintOf } from "../../../report-actions";

function Delta({ now, before }: { now: number | null; before: number | null }) {
  if (now == null || before == null || now === before) return null;
  const d = now - before;
  return <span className={`text-xs font-semibold ${d > 0 ? "text-emerald-700" : "text-red-700"}`}>{d > 0 ? `▲ ${d}%` : `▼ ${-d}%`}</span>;
}

function Bar({ value, max }: { value: number | null; max: number }) {
  if (value == null) return <span className="text-slate-400">–</span>;
  return (
    <span className="flex items-center justify-end gap-1">
      <span className="hidden h-2 w-16 rounded-full bg-slate-100 sm:block print:block">
        <span className="block h-2 rounded-full bg-brand" style={{ width: `${(100 * value) / (max || 1)}%` }} />
      </span>
      {value}
    </span>
  );
}

// Clubrapport for the club manager and head trainer: totals, groups, a comparison of the
// trainers and the players, each table downloadable for Excel.
export default async function ClubReportPage({ params, searchParams }: PageProps<"/clubs/[id]/report">) {
  const { id } = await params;
  const sp = await searchParams;
  const period = readPeriod(sp);
  const t = await getTranslations("clubReport");
  const tr = await getTranslations("report");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: club } = await supabase.from("club").select("id, name").eq("id", id).maybeSingle();
  if (!club) notFound();
  const [{ data, error }, { data: me }] = await Promise.all([
    supabase.rpc("club_report", { p_club: id, p_from: period.from, p_to: period.to }),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  // Not allowed (other profile) is "not found"; anything else is a real error, so it is
  // logged and shown instead of hiding behind "not found".
  if (error?.code === "42501" || (!error && !data)) notFound();
  if (error) throw new Error(`club_report: ${error.code} ${error.message}`);
  const r = data as ClubReport;
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const q = `p=${period.key}&from=${period.from}&to=${period.to}`;
  const maxGiven = Math.max(0, ...r.trainers.map((x) => x.given));
  const attention = r.players.filter((p) => p.total >= 3 && (p.pct ?? 100) < 60);
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");

  const exportLink = (part: (typeof EXPORT_PARTS)[number]) => (
    <a href={`/clubs/${id}/report/export?part=${part}&${q}`} className="text-xs text-brand hover:underline print:hidden">
      ⬇ {t("excel")}
    </a>
  );

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/clubs/${id}`} className="text-sm text-brand hover:underline print:hidden">
            ← {club.name}
          </Link>
          <h1 className="page-title">
            {t("title")}: {club.name}
          </h1>
          <p className="text-sm text-slate-600">
            {date(r.period.from)} – {date(r.period.to)}
          </p>
        </div>
        <ReportPrintButton log={logReportPrintOf.bind(null, "club_report", id)} label={tr("pdf")} />
      </div>
      <PeriodForm period={period} />

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{tr("attendance")}</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold">{r.totals.attendance_now == null ? "–" : `${r.totals.attendance_now}%`}</span>
            <Delta now={r.totals.attendance_now} before={r.totals.attendance_before} />
          </div>
        </div>
        {[
          [t("given"), r.totals.given, r.totals.cancelled ? t("cancelledN", { n: r.totals.cancelled }) : ""],
          [t("groups"), r.totals.groups, ""],
          [t("players"), r.totals.players, ""],
        ].map(([label, value, sub]) => (
          <div key={String(label)} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
            {sub && <div className="text-xs text-slate-500">{sub}</div>}
          </div>
        ))}
      </section>

      {attention.length > 0 && (
        <section className="card flex flex-col gap-1 border-amber-300 bg-amber-50 break-inside-avoid">
          <h2 className="font-semibold">{t("attention")}</h2>
          <ul className="text-sm">
            {attention.map((p) => (
              <li key={p.id}>
                <Link href={`/players/${p.id}/report?${q}`} className="hover:text-brand">
                  {t("lowAttendance", { name: p.name, pct: p.pct ?? 0, n: p.attended, total: p.total })}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t("perGroup")}</h2>
          {exportLink("groups")}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1">{t("group")}</th>
                <th className="py-1 text-right">{t("players")}</th>
                <th className="py-1 text-right">{t("given")}</th>
                <th className="py-1 text-right">%</th>
                <th className="py-1 text-right">★</th>
                <th className="py-1 pl-2">{t("trainers")}</th>
              </tr>
            </thead>
            <tbody>
              {r.groups.map((g) => (
                <tr key={g.id} className="border-t border-slate-100">
                  <td className="py-1">
                    <Link href={`/groups/${g.id}/report?${q}`} className="hover:text-brand">
                      {g.name}
                    </Link>
                  </td>
                  <td className="py-1 text-right">{g.players}</td>
                  <td className="py-1 text-right">
                    {g.given}
                    {g.cancelled ? <span className="text-xs text-slate-500"> (−{g.cancelled})</span> : null}
                  </td>
                  <td className={`py-1 text-right font-semibold ${(g.attendance ?? 100) < 60 ? "text-red-700" : ""}`}>
                    {g.attendance == null ? "–" : `${g.attendance}%`}
                  </td>
                  <td className="py-1 text-right">{g.avg == null ? "–" : g.avg.toFixed(1)}</td>
                  <td className="py-1 pl-2 text-slate-600">{g.trainers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t("perTrainer")}</h2>
          {exportLink("trainers")}
        </div>
        {r.trainers.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1">{t("trainer")}</th>
                  <th className="py-1 text-right">{t("given")}</th>
                  <th className="py-1 text-right">{t("groups")}</th>
                  <th className="py-1 text-right" title={t("evaluatedHelp")}>
                    {t("evaluated")}
                  </th>
                  <th className="py-1 text-right" title={t("ratedHelp")}>
                    {t("rated")}
                  </th>
                  <th className="py-1 text-right">%</th>
                  <th className="py-1 text-right">★</th>
                </tr>
              </thead>
              <tbody>
                {r.trainers.map((x) => (
                  <tr key={x.id} className="border-t border-slate-100">
                    <td className="py-1">{x.name}</td>
                    <td className="py-1 text-right">
                      <Bar value={x.given} max={maxGiven} />
                    </td>
                    <td className="py-1 text-right">{x.groups}</td>
                    <td className="py-1 text-right">{pct(x.evaluated, x.given)}</td>
                    <td className="py-1 text-right">{pct(x.rated, x.given)}</td>
                    <td className="py-1 text-right">{x.attendance == null ? "–" : `${x.attendance}%`}</td>
                    <td className="py-1 text-right">{x.avg == null ? "–" : x.avg.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-slate-500">{t("trainerHelp")}</p>
          </div>
        ) : (
          <p className="text-sm text-slate-600">{t("noTrainings")}</p>
        )}
      </section>

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t("perPlayer")}</h2>
          {exportLink("players")}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1">{t("player")}</th>
                <th className="py-1 text-right">{t("attended")}</th>
                <th className="py-1 text-right">%</th>
                <th className="py-1 text-right">★</th>
                <th className="py-1 text-right">{t("matchesShort")}</th>
              </tr>
            </thead>
            <tbody>
              {r.players.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="py-1">
                    <Link href={`/players/${p.id}/report?${q}`} className="hover:text-brand">
                      {p.name}
                    </Link>{" "}
                    <span className="font-mono text-xs text-slate-500">{p.ranking}</span>
                  </td>
                  <td className="py-1 text-right">
                    {p.attended}/{p.total}
                  </td>
                  <td className={`py-1 text-right font-semibold ${(p.pct ?? 100) < 60 ? "text-red-700" : ""}`}>{p.pct == null ? "–" : `${p.pct}%`}</td>
                  <td className="py-1 text-right">{p.avg == null ? "–" : p.avg.toFixed(1)}</td>
                  <td className="py-1 text-right">{p.played ? `${p.won}/${p.played}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-slate-500">
        {tr("footer", { name: me?.full_name || me?.email || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}
