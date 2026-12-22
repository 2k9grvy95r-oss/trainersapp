import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { PERIODS, readPeriod } from "@/lib/period";
import { exerciseLabel } from "@/lib/exercises";
import { ReportPrintButton } from "@/components/report-print-button";
import { logGroupReportPrint } from "./actions";

type GroupReport = {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  attendance: { now: number | null; before: number | null };
  trainings: { id: string; date: string; status: string; trainer: string | null; present: number; total: number; avg: number | null; exercises: number }[];
  players: {
    id: string;
    name: string;
    total: number;
    attended: number;
    excused: number;
    absent: number;
    injured: number;
    pct: number | null;
    avg: number | null;
    missed_run: number;
  }[];
  themes: { code: string; name_nl: string; name_fr: string | null; name_en: string | null; minutes: number; count: number }[];
  exercises: {
    id: string;
    number: number | null;
    variant: string | null;
    title: string | null;
    used: number;
    avg: number | null;
    ratings: number;
    too_hard: number;
    too_easy: number;
  }[];
};

function Delta({ now, before }: { now: number | null; before: number | null }) {
  if (now == null || before == null || now === before) return null;
  const d = now - before;
  return <span className={`text-xs font-semibold ${d > 0 ? "text-emerald-700" : "text-red-700"}`}>{d > 0 ? `▲ ${d}%` : `▼ ${-d}%`}</span>;
}

// Groepsrapport: attendance per training and per player, themes and minutes, exercises
// and signals. For the group's trainers, the head trainer and the club manager.
export default async function GroupReportPage({ params, searchParams }: PageProps<"/groups/[id]/report">) {
  const { id } = await params;
  const sp = await searchParams;
  const period = readPeriod(sp);
  const t = await getTranslations("groupReport");
  const tr = await getTranslations("report");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const { data: group } = await supabase.from("training_group").select("id, name").eq("id", id).maybeSingle();
  if (!group) notFound();
  const [{ data, error }, { data: me }] = await Promise.all([
    supabase.rpc("group_report", { p_group: id, p_from: period.from, p_to: period.to }),
    supabase.from("profile").select("full_name:display_name").eq("id", user!.id).maybeSingle(),
  ]);
  if (error || !data) notFound();
  const r = data as GroupReport;

  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const short = (d: string) => format.dateTime(new Date(d), { day: "numeric", month: "short" });
  const themeName = (th: GroupReport["themes"][number]) => (locale === "fr" ? th.name_fr : locale === "en" ? th.name_en : th.name_nl) || th.name_nl;
  const given = r.trainings.filter((x) => x.status === "given");
  const cancelled = r.trainings.filter((x) => x.status === "cancelled").length;
  const totalMinutes = r.themes.reduce((s, x) => s + x.minutes, 0);

  // Signals for the trainer.
  const missingRun = r.players.filter((p) => p.missed_run >= 3);
  const ready = r.players.filter((p) => (p.avg ?? 0) >= 4 && (p.pct ?? 0) >= 80 && p.total >= 3);
  const tooHard = r.exercises.filter((e) => (e.ratings >= 3 && (e.avg ?? 5) <= 2.5) || e.too_hard > e.too_easy + 1);

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/groups/${id}`} className="text-sm text-brand hover:underline print:hidden">
            ← {group.name}
          </Link>
          <h1 className="page-title">
            {t("title")}: {group.name}
          </h1>
          <p className="text-sm text-slate-600">
            {date(r.period.from)} – {date(r.period.to)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <a href={`/groups/${id}/report/attendance?p=${period.key}&from=${period.from}&to=${period.to}`} className="btn-secondary" download>
            {t("attendanceExcel")}
          </a>
          <ReportPrintButton log={logGroupReportPrint.bind(null, id)} label={tr("pdf")} />
        </div>
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-2 print:hidden">
        <label className="flex flex-col text-xs text-slate-600">
          {tr("period")}
          <select name="p" defaultValue={period.key} className="input">
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {tr(`periods.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {tr("from")}
          <input type="date" name="from" defaultValue={period.from} className="input" />
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {tr("to")}
          <input type="date" name="to" defaultValue={period.to} className="input" />
        </label>
        <button className="btn-secondary">{tr("show")}</button>
      </form>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{tr("attendance")}</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold">{r.attendance.now == null ? "–" : `${r.attendance.now}%`}</span>
            <Delta now={r.attendance.now} before={r.attendance.before} />
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{t("given")}</div>
          <span className="text-2xl font-bold">{given.length}</span>
          {cancelled > 0 && <div className="text-xs text-slate-500">{t("cancelled", { n: cancelled })}</div>}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{t("players")}</div>
          <span className="text-2xl font-bold">{r.players.length}</span>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{t("minutes")}</div>
          <span className="text-2xl font-bold">{totalMinutes}</span>
        </div>
      </section>

      {(missingRun.length > 0 || ready.length > 0 || tooHard.length > 0) && (
        <section className="card flex flex-col gap-1 border-amber-300 bg-amber-50 break-inside-avoid">
          <h2 className="font-semibold">{t("signals")}</h2>
          <ul className="text-sm">
            {missingRun.map((p) => (
              <li key={`m-${p.id}`}>🚫 {t("missingRun", { name: p.name, n: p.missed_run })}</li>
            ))}
            {ready.map((p) => (
              <li key={`r-${p.id}`}>⭐ {t("ready", { name: p.name })}</li>
            ))}
            {tooHard.map((e) => (
              <li key={`h-${e.id}`}>⚠️ {t("tooHard", { card: `${exerciseLabel(e)}${e.title && e.number != null ? ` · ${e.title}` : ""}` })}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("perPlayer")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1">{t("player")}</th>
                <th className="py-1 pl-3 text-right">%</th>
                <th className="py-1 pl-3 text-right">{t("present")}</th>
                <th className="py-1 pl-3 text-right">{t("excused")}</th>
                <th className="py-1 pl-3 text-right">{t("absent")}</th>
                <th className="py-1 pl-3 text-right">{t("injured")}</th>
                <th className="py-1 pl-3 text-right">★</th>
              </tr>
            </thead>
            <tbody>
              {r.players.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="py-1">
                    <Link href={`/players/${p.id}/report?p=${period.key}&from=${period.from}&to=${period.to}`} className="hover:text-brand">
                      {p.name}
                    </Link>
                  </td>
                  <td className={`py-1 pl-3 text-right font-semibold ${(p.pct ?? 100) < 60 ? "text-red-700" : ""}`}>{p.pct == null ? "–" : `${p.pct}%`}</td>
                  <td className="py-1 pl-3 text-right">
                    {p.attended}/{p.total}
                  </td>
                  <td className="py-1 pl-3 text-right">{p.excused || ""}</td>
                  <td className="py-1 pl-3 text-right">{p.absent || ""}</td>
                  <td className="py-1 pl-3 text-right">{p.injured || ""}</td>
                  <td className="py-1 pl-3 text-right">{p.avg == null ? "–" : p.avg.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("trainings")}</h2>
        {r.trainings.length ? (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {r.trainings.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <Link href={`/trainings/${x.id}`} className="hover:text-brand">
                  {short(x.date)} {x.trainer ? `· ${x.trainer}` : ""}
                </Link>
                <span className="text-slate-600">
                  {x.status === "cancelled"
                    ? t("statusCancelled")
                    : `${x.present}/${x.total} · ${t("cards", { n: x.exercises })}${x.avg != null ? ` · ${x.avg.toFixed(1)} ★` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noTrainings")}</p>
        )}
      </section>

      {r.themes.length > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{tr("themes")}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {r.themes.map((th) => (
              <li key={th.code} className="grid grid-cols-[9rem_1fr_4rem] items-center gap-2">
                <span className="truncate">{themeName(th)}</span>
                <span className="h-2 rounded-full bg-slate-100">
                  <span className="block h-2 rounded-full bg-brand" style={{ width: `${(100 * th.minutes) / (r.themes[0]?.minutes || 1)}%` }} />
                </span>
                <span className="text-right">{th.minutes} min</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.exercises.length > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{t("exercises")}</h2>
          <ul className="text-sm">
            {r.exercises.slice(0, 15).map((e) => (
              <li key={e.id}>
                <Link href={`/exercises/${e.id}`} className="hover:text-brand">
                  {exerciseLabel(e)}
                  {e.title && e.number != null ? ` · ${e.title}` : ""}
                </Link>{" "}
                <span className="text-slate-500">
                  · {t("usedTimes", { n: e.used })}
                  {e.avg != null ? ` · ${e.avg.toFixed(1)} ★` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs text-slate-500">
        {tr("footer", { name: me?.full_name || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}
