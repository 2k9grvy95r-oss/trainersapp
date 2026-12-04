import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { PeriodForm } from "@/components/period-form";

type AdminReport = {
  period: { from: string; to: string };
  usage: Record<"users" | "new_users" | "active_users" | "clubs" | "clubs_in_use" | "players" | "trainings" | "ratings" | "events" | "messages", number>;
  regions: { wing: string; province: string; clubs: number; in_use: number; players: number; trainings: number }[];
  months: { month: string; users: number; trainings: number }[];
  privacy: {
    actions: Record<string, number>;
    top_viewers: { actor: string; views: number; players: number }[];
    minors: number;
    minors_with_consent: number;
    consents_expiring: number;
    erasures_open: number;
    erasures_done: number;
  };
};

// Admin report: use of the app per wing and province, growth per month, and the privacy
// overview (what was logged, who looked most at personal data, consents and erasures).
export default async function AdminReportPage({ searchParams }: PageProps<"/admin/report">) {
  const sp = await searchParams;
  const period = readPeriod(sp);
  const t = await getTranslations("adminReport");
  const ta = await getTranslations("admin");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("admin_report", { p_from: period.from, p_to: period.to });
  if (error || !data) notFound();
  const r = data as AdminReport;
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const maxMonth = Math.max(1, ...r.months.map((m) => m.trainings));
  const consentPct = r.privacy.minors ? Math.round((100 * r.privacy.minors_with_consent) / r.privacy.minors) : null;

  const tiles: [string, number | string, string?][] = [
    [t("users"), r.usage.users, t("newActive", { new: r.usage.new_users, active: r.usage.active_users })],
    [t("clubsInUse"), `${r.usage.clubs_in_use}/${r.usage.clubs}`],
    [t("players"), r.usage.players],
    [t("trainings"), r.usage.trainings, t("ratings", { n: r.usage.ratings })],
  ];

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/admin" className="text-sm text-brand hover:underline print:hidden">
            ← {ta("title")}
          </Link>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-sm text-slate-600">
            {date(r.period.from)} – {date(r.period.to)}
          </p>
        </div>
      </div>
      <PeriodForm period={period} />

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
            {sub && <div className="text-xs text-slate-500">{sub}</div>}
          </div>
        ))}
      </section>

      {r.months.length > 1 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{t("perMonth")}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {r.months.map((m) => (
              <li key={m.month} className="grid grid-cols-[6rem_1fr_8rem] items-center gap-2">
                <span>{format.dateTime(new Date(m.month), { month: "short", year: "numeric" })}</span>
                <span className="h-2 rounded-full bg-slate-100">
                  <span className="block h-2 rounded-full bg-brand" style={{ width: `${(100 * m.trainings) / maxMonth}%` }} />
                </span>
                <span className="text-right text-slate-600">{t("monthLine", { trainings: m.trainings, users: m.users })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("perRegion")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1">{t("province")}</th>
                <th className="py-1 text-right">{t("clubsInUse")}</th>
                <th className="py-1 text-right">{t("players")}</th>
                <th className="py-1 text-right">{t("trainings")}</th>
              </tr>
            </thead>
            <tbody>
              {r.regions.map((x) => (
                <tr key={`${x.wing}-${x.province}`} className="border-t border-slate-100">
                  <td className="py-1">
                    {x.province} <span className="text-xs text-slate-500">{x.wing}</span>
                  </td>
                  <td className="py-1 text-right">
                    {x.in_use}/{x.clubs}
                  </td>
                  <td className="py-1 text-right">{x.players}</td>
                  <td className="py-1 text-right">{x.trainings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card flex flex-col gap-3 break-inside-avoid">
        <h2 className="font-semibold">{t("privacy")}</h2>
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div>
            <div className="text-xs text-slate-500">{t("consent")}</div>
            <strong className="text-lg">{consentPct == null ? "–" : `${consentPct}%`}</strong>
            <div className="text-xs text-slate-500">{t("consentLine", { n: r.privacy.minors_with_consent, total: r.privacy.minors })}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t("expiring")}</div>
            <strong className="text-lg">{r.privacy.consents_expiring}</strong>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t("erasuresOpen")}</div>
            <strong className="text-lg">{r.privacy.erasures_open}</strong>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t("erasuresDone")}</div>
            <strong className="text-lg">{r.privacy.erasures_done}</strong>
          </div>
        </div>
        <div>
          <h3 className="text-sm font-semibold">{t("logged")}</h3>
          {Object.keys(r.privacy.actions).length ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {Object.entries(r.privacy.actions)
                .sort((a, b) => b[1] - a[1])
                .map(([action, n]) => (
                  <li key={action}>
                    <span className="font-mono text-xs">{action}</span>: {n}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("nothingLogged")}</p>
          )}
        </div>
        {r.privacy.top_viewers.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold">{t("topViewers")}</h3>
            <ul className="text-sm">
              {r.privacy.top_viewers.map((v, i) => (
                <li key={i}>{t("viewerLine", { actor: v.actor, views: v.views, players: v.players })}</li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">{t("topViewersHelp")}</p>
          </div>
        )}
        <Link href="/privacy" className="text-sm text-brand hover:underline print:hidden">
          {t("auditLink")} →
        </Link>
      </section>
    </div>
  );
}
