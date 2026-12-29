import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { isOrgType } from "@/lib/club";
import { booksHere } from "@/lib/books";
import { DENOMINATIONS } from "@/lib/till";
import { dayDate, euro, todayBrussels } from "@/lib/volunteer";
import { deleteTill, saveTill } from "../../../../club/year-actions";
import { TillForm } from "./till-form";

type Count = { id: string; count_date: string; counts: Record<string, number>; opening_cents: number; counted_cents: number; left_cents: number; note: string | null };

// The till of the bar: count the coins and notes, and the takings go to the cash journal.
export default async function TillPage({ params, searchParams }: PageProps<"/org/[type]/[id]/till">) {
  const { type, id } = await params;
  if (!isOrgType(type)) notFound();
  const sp = await searchParams;
  const path = `/org/${type}/${id}/till`;
  const t = await getTranslations("clubYear");
  const tf = await getTranslations("finance");
  const tc = await getTranslations("clubHub");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  await booksHere(supabase, type, id);
  const [{ data: name }, { data: board }, { data: money }, { data: countData }, { data: cats }, { data: events }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_is_board", { p_type: type, p_org: id }),
    supabase.rpc("org_can_money", { p_type: type, p_org: id }),
    supabase.from("till_count").select("id, count_date, counts, opening_cents, counted_cents, left_cents, note").eq("org_type", type).eq("org_id", id)
      .order("count_date", { ascending: false }).order("created_at", { ascending: false }).limit(60),
    supabase.from("fin_category").select("id, name").eq("org_type", type).eq("org_id", id).eq("kind", "income").order("sort").order("name"),
    type === "club"
      ? supabase.from("volunteer_event").select("id, title").eq("club_id", id).eq("is_template", false).order("starts_on", { ascending: false }).limit(30)
      : Promise.resolve({ data: null }),
  ]);
  if (!name || !board) notFound();
  const counts = (countData ?? []) as Count[];
  const eur = (c: number) => euro(c, locale);
  const bar = (cats ?? []).find((c) => /bar|toog|kantine|drank|buvette|cafet/i.test(c.name))?.id ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("till")}</h1>
        <p className="page-sub">{name}</p>
      </div>
      <TabBack href={`/org/${type}/${id}/finance`} label={tc("finance")} tab={null} />
      <Flash msg={sp.msg} />
      {money && (
        <TillForm
          key={counts[0]?.id ?? "first"} action={saveTill} opening={counts[0]?.left_cents ?? 0} locale={locale}
          texts={{ count: t("tillCount"), total: t("tillTotal"), opening: t("tillOpening"), openingHelp: t("tillOpeningHelp"), takings: t("tillTakings"), short: t("tillShort"), left: t("tillLeft"), leftHelp: t("tillLeftHelp"), number: t("tillNumber") }}
        >
          <input type="hidden" name="org_type" value={type} />
          <input type="hidden" name="org_id" value={id} />
          <div className="flex flex-wrap gap-2">
            <input name="count_date" type="date" required className="input" defaultValue={todayBrussels()} aria-label={tf("date")} />
            <select name="category_id" className="input flex-1" defaultValue={bar} aria-label={tf("category")}>
              <option value="">{tf("category")}…</option>
              {(cats ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {type === "club" && (events ?? []).length > 0 && (
              <select name="volunteer_event_id" className="input flex-1" defaultValue="" aria-label={tf("event")}>
                <option value="">{tf("event")}…</option>
                {(events ?? []).map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
              </select>
            )}
          </div>
          <input name="note" maxLength={250} className="input" placeholder={t("tillNote")} aria-label={t("tillNote")} />
          <button className="btn-primary self-start">{t("tillBook")}</button>
        </TillForm>
      )}
      <section className="card flex flex-col gap-1 text-sm">
        <h2 className="font-semibold">{t("tillHistory")}</h2>
        <ul className="flex flex-col divide-y divide-slate-100">
          {counts.map((c) => {
            const takings = c.counted_cents - c.opening_cents;
            return (
              <li key={c.id} className="flex items-start justify-between gap-2 py-2">
                <details className="flex-1">
                  <summary className="cursor-pointer">
                    {format.dateTime(dayDate(c.count_date), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
                    {c.note && <span className="text-xs text-slate-500"> · {c.note}</span>}
                  </summary>
                  <div className="mt-1 text-xs text-slate-500">
                    <div>{DENOMINATIONS.filter((d) => c.counts[d]).map((d) => `${c.counts[d]} × ${eur(d)}`).join(" · ")}</div>
                    <div>{t("tillLine", { counted: eur(c.counted_cents), opening: eur(c.opening_cents), left: eur(c.left_cents) })}</div>
                  </div>
                </details>
                <span className={`whitespace-nowrap font-medium ${takings < 0 ? "text-red-700" : "text-emerald-700"}`}>{takings < 0 ? "−" : "+"}{eur(Math.abs(takings))}</span>
                {money && (
                  <form action={deleteTill} data-confirm>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="back" value={path} />
                    <button className="text-xs text-red-700" aria-label={tf("remove")}>×</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {!counts.length && <p className="text-slate-600">{t("tillNone")}</p>}
        <p className="text-xs text-slate-500">{t("tillJournal")} <Link href={`/org/${type}/${id}/finance?tab=journal`} className="text-brand">{tf("journal")}</Link></p>
      </section>
    </div>
  );
}
