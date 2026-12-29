import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { isOrgType } from "@/lib/club";
import { booksHere } from "@/lib/books";
import { dayDate } from "@/lib/volunteer";
import { bookBankLine, importBankCsv } from "../../../money-actions";

type Line = { id: string; booked_on: string; amount_cents: number; counterparty: string | null; message: string | null; status: string };

// Bank statements (as "Dagafschriften" in Ledenbeheer): the treasurer uploads the CSV export of the
// bank. Payments with the structured message of a membership fee or a meal order are matched and
// booked automatically; the rest is booked here with a category, or ignored.
export default async function BankPage({ params, searchParams }: PageProps<"/org/[type]/[id]/bank">) {
  const { type, id } = await params;
  const sp = await searchParams;
  if (!isOrgType(type)) notFound();
  const path = `/org/${type}/${id}/bank`;
  const t = await getTranslations("money");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  await booksHere(supabase, type, id);

  const [{ data: name }, { data: money }, { data: linesData }, { data: cats }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_can_money", { p_type: type, p_org: id }),
    supabase.from("bank_line").select("id, booked_on, amount_cents, counterparty, message, status").eq("org_type", type).eq("org_id", id).order("booked_on", { ascending: false }).limit(300),
    supabase.from("fin_category").select("id, name, kind").eq("org_type", type).eq("org_id", id).order("sort").order("name"),
  ]);
  if (!name || !money) notFound();
  const lines = (linesData ?? []) as Line[];
  const open = lines.filter((l) => l.status === "open");
  const doneLines = lines.filter((l) => l.status !== "open");
  const eur = (c: number) => format.number(c / 100, { style: "currency", currency: "EUR" });
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const back = <input type="hidden" name="back" value={path} />;
  const imported = sp.msg === "bankImported" ? { n: Number(sp.new ?? 0), m: Number(sp.matched ?? 0) } : null;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("bank")}</h1>
        <p className="page-sub">{name as string}</p>
      </div>
      <TabBack href={`/org/${type}/${id}/finance`} label={t("finance")} tab={null} />
      {imported ? (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t("imported", { new: imported.n, matched: imported.m })}</p>
      ) : (
        <Flash msg={sp.msg} />
      )}

      <form action={importBankCsv} className="card flex flex-col gap-2 text-sm">
        <input type="hidden" name="org_type" value={type} />
        <input type="hidden" name="org_id" value={id} />
        {back}
        <h2 className="section-title">{t("importTitle")}</h2>
        <p className="text-xs text-slate-500">{t("importHelp")}</p>
        <input type="file" name="file" accept=".csv,text/csv,text/plain" required className="text-sm" />
        <button className="btn-primary self-start">{t("import")}</button>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("toBook", { count: open.length })}</h2>
        {open.length === 0 && <p className="card text-sm text-slate-600">{t("nothingOpen")}</p>}
        {open.map((l) => (
          <form key={l.id} action={bookBankLine} className="card flex flex-col gap-2 text-sm">
            <input type="hidden" name="id" value={l.id} />
            {back}
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{l.counterparty || t("unknown")}</span>
              <span className={l.amount_cents > 0 ? "font-semibold text-emerald-700" : "font-semibold text-red-700"}>{eur(l.amount_cents)}</span>
            </div>
            <div className="text-xs text-slate-500">{day(l.booked_on)}{l.message ? ` · ${l.message}` : ""}</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select name="category_id" className="input py-1" aria-label={t("category")} defaultValue="">
                <option value="">{t("noCategory")}</option>
                {(cats ?? []).filter((c) => c.kind === (l.amount_cents > 0 ? "income" : "expense")).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input name="description" className="input py-1" placeholder={t("description")} aria-label={t("description")} />
            </div>
            <div className="flex gap-2">
              <button name="ignore" value="0" className="btn-primary">{t("book")}</button>
              <button name="ignore" value="1" className="btn-secondary">{t("ignore")}</button>
            </div>
          </form>
        ))}
      </section>

      {doneLines.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-medium">{t("handled", { count: doneLines.length })}</summary>
          <ul className="mt-2">
            {doneLines.map((l) => (
              <li key={l.id} className="flex justify-between gap-2 border-b border-slate-100 py-1 last:border-0">
                <span className="min-w-0 truncate">{day(l.booked_on)} · {l.counterparty || l.message || "–"}</span>
                <span className="shrink-0">{eur(l.amount_cents)} · {t(`status_${l.status}`)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs text-slate-500">{t("bankPrivacy")}</p>
    </div>
  );
}
