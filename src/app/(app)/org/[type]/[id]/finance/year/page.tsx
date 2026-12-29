import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { bookYear, isOrgType } from "@/lib/club";
import { booksHere } from "@/lib/books";
import { balanceAfter, loadEntries } from "@/lib/fin-entries";
import { dayDate, euro, todayBrussels } from "@/lib/volunteer";

type Category = { id: string; name: string; kind: "income" | "expense"; budget: number | null; actual: number };
type Overview = { from: string; to: string; categories: Category[]; uncategorised: { income: number; expense: number } };

// One book year on paper (or PDF) for the general assembly: budget and actual per category, the
// result, and what was on the bank and in cash at the start and at the end.
export default async function YearReportPage({ params, searchParams }: PageProps<"/org/[type]/[id]/finance/year">) {
  const { type, id } = await params;
  if (!isOrgType(type)) notFound();
  const sp = await searchParams;
  const t = await getTranslations("finance");
  const tc = await getTranslations("clubHub");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  await booksHere(supabase, type, id);

  const [{ data: name }, { data: setting }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.from("fin_setting").select("year_start_month, opening_bank_cents, opening_cash_cents").eq("org_type", type).eq("org_id", id).maybeSingle(),
  ]);
  const startMonth = setting?.year_start_month ?? 7;
  const asked = Number(typeof sp.year === "string" ? sp.year : NaN);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : bookYear(todayBrussels(), startMonth);
  const { data } = await supabase.rpc("fin_overview", { p_type: type, p_org: id, p_year: year });
  const ov = data as Overview | null;
  if (!name || !ov) notFound();

  const entries = await loadEntries(supabase, type, id, null, ov.to);
  const start = balanceAfter(entries.filter((e) => e.entry_date < ov.from), {
    bank: setting?.opening_bank_cents ?? 0,
    cash: setting?.opening_cash_cents ?? 0,
  });
  const end = balanceAfter(entries.filter((e) => e.entry_date >= ov.from), start);
  const eur = (c: number) => euro(c, locale);
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const total = (kind: "income" | "expense") =>
    ov.categories.filter((c) => c.kind === kind).reduce((s, c) => s + c.actual, 0) + ov.uncategorised[kind];
  const budget = (kind: "income" | "expense") => ov.categories.filter((c) => c.kind === kind).reduce((s, c) => s + (c.budget ?? 0), 0);
  const num = "py-1 pl-2 text-right tabular-nums";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{t("yearReport")}</h1>
          <p className="page-sub">{name} · {t("bookYear", { year: startMonth === 1 ? String(year) : `${year}-${year + 1}` })}</p>
          <p className="text-xs text-slate-500">{day(ov.from)} – {day(ov.to)}</p>
        </div>
        <PrintButton label={t("printPdf")} />
      </div>
      <div className="print:hidden">
        <TabBack href={`/org/${type}/${id}/finance?tab=overview&year=${year}`} label={tc("finance")} tab={null} />
      </div>
      {(["income", "expense"] as const).map((k) => (
        <section key={k} className="card break-inside-avoid text-sm">
          <h2 className="font-semibold">{t(k)}</h2>
          <table className="w-full">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1">{t("category")}</th>
                <th className={num}>{t("budgeted")}</th>
                <th className={num}>{t("actual")}</th>
              </tr>
            </thead>
            <tbody>
              {ov.categories.filter((c) => c.kind === k).map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="py-1">{c.name}</td>
                  <td className={num}>{c.budget != null ? eur(c.budget) : "–"}</td>
                  <td className={num}>{eur(c.actual)}</td>
                </tr>
              ))}
              {ov.uncategorised[k] > 0 && (
                <tr className="border-t border-slate-100">
                  <td className="py-1">{t("uncategorised")}</td>
                  <td className={num}>–</td>
                  <td className={num}>{eur(ov.uncategorised[k])}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-300 font-semibold">
                <td className="py-1">{t("total")}</td>
                <td className={num}>{eur(budget(k))}</td>
                <td className={num}>{eur(total(k))}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      ))}
      <section className="card break-inside-avoid text-sm">
        <h2 className="font-semibold">{t("moneyYear")}</h2>
        <table className="w-full">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th />
              <th className={num}>{t("yearBegin")}</th>
              <th className={num}>{t("yearEnd")}</th>
            </tr>
          </thead>
          <tbody>
            {(["bank", "cash"] as const).map((a) => (
              <tr key={a} className="border-t border-slate-100">
                <td className="py-1">{t(a)}</td>
                <td className={num}>{eur(start[a])}</td>
                <td className={num}>{eur(end[a])}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-300 font-semibold">
              <td className="py-1">{t("total")}</td>
              <td className={num}>{eur(start.bank + start.cash)}</td>
              <td className={num}>{eur(end.bank + end.cash)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 font-semibold">{t("result")}: {eur(total("income") - total("expense"))}</p>
      </section>
    </div>
  );
}
