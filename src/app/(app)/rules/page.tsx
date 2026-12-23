import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { bookDocument, BOOKS, RULES, ruleSeason, type Book } from "@/lib/rules";
import { todayBrussels } from "@/lib/volunteer";
import { saveRuleSources } from "./actions";

type Source = { key: string; document_id: string | null; page: number | null; checked_season: number | null };
type Doc = { id: string; org: string; title: string; url: string | null };

// The rules of the sport the app checks, in plain words, with the article and the page in the book.
// Every red warning links to its rule here. The admin looks at the list once a season (?edit=1).
export default async function RulesPage({ searchParams }: PageProps<"/rules">) {
  const sp = await searchParams;
  const t = await getTranslations("rules");
  const { supabase } = await requireUser();
  const tn = await getTranslations("notifications");
  const [{ data: sourceData }, { data: docData }, { data: admin }, { data: dateData }] = await Promise.all([
    supabase.from("rule_source").select("key, document_id, page, checked_season"),
    supabase.rpc("public_documents"),
    supabase.rpc("is_admin"),
    supabase.from("federation_date").select("key, month, day, days_before").order("month").order("day"),
  ]);
  const sources = (sourceData ?? []) as Source[];
  const docs = (docData ?? []) as Doc[];
  const edit = !!admin && sp.edit === "1";
  const season = ruleSeason(todayBrussels());
  const name = (year: number) => `${year}-${year + 1}`;
  const sourceOf = (key: string) => sources.find((s) => s.key === key);
  const unchecked = RULES.filter((r) => sourceOf(r.key)?.checked_season !== season).length;

  const list = (Object.keys(BOOKS) as Book[]).map((book) => {
    const doc = bookDocument(book, sources, docs) as Doc | null;
    return (
      <section key={book} className="flex flex-col gap-2">
        <h2 className="section-title">{t(`book_${book}`)}</h2>
        {edit && (
          <label className="card flex flex-col gap-1 text-sm">
            <span className="label">{t("document")}</span>
            <select name={`book_${book}`} className="input" defaultValue={doc?.id ?? ""}>
              <option value="">{t("noDocument")}</option>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.org}: {d.title}</option>)}
            </select>
          </label>
        )}
        {RULES.filter((r) => r.book === book).map((r) => {
          const s = sourceOf(r.key);
          const page = s?.page ?? r.page;
          const href = doc && `${doc.url ?? `/club/documents/${doc.id}`}#page=${page}`;
          return (
            <article key={r.key} id={r.key} className="card flex scroll-mt-28 flex-col gap-1 text-sm target:ring-2 target:ring-brand">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{t(`title_${r.key}`)}</h3>
                {r.article && <span className="shrink-0 font-mono text-xs text-slate-500">{t("article", { nr: r.article })}</span>}
              </div>
              <p className="text-slate-700">{t(`text_${r.key}`)}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                {href
                  ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand hover:underline">{t("open", { page })}</a>
                  : <span>{t("missing", { page })}</span>}
                {s?.checked_season && <span>✓ {t("checked", { season: name(s.checked_season) })}</span>}
              </div>
              {edit && (
                <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-2">
                  <label className="flex items-center gap-2">
                    {t("page")}
                    <input name={`page_${r.key}`} type="number" min={1} max={2000} className="input w-20 py-1" defaultValue={page} />
                  </label>
                  <label className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" name={`checked_${r.key}`} defaultChecked={s?.checked_season === season} />
                    {t("checkedNow", { season: name(season) })}
                  </label>
                </div>
              )}
            </article>
          );
        })}
      </section>
    );
  });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{t("sub")}</p>
      </div>
      <TabBack href={edit ? "/admin" : "/club/documents"} label={t(edit ? "backAdmin" : "backDocuments")} tab={null} />
      <Flash msg={sp.msg} />
      {!!admin && !edit && <Link href="/rules?edit=1" className="btn-secondary self-start">{t("edit")}</Link>}
      {edit ? (
        <form action={saveRuleSources} className="flex flex-col gap-4">
          <p className="card text-sm text-slate-600">{unchecked ? t("editHelp", { season: name(season), count: unchecked }) : t("allChecked", { season: name(season) })}</p>
          {list}
          <section className="card flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{t("datesTitle")}</h2>
            <p className="text-slate-600">{t("datesHelp")}</p>
            {(dateData ?? []).map((d) => {
              const label = tn(`fed.${d.key}`);
              const box = (field: "day" | "month" | "days_before", max: number) => (
                <input name={`${field === "days_before" ? "before" : field}_${d.key}`} type="number" min={field === "days_before" ? 0 : 1} max={max} required
                  className="input w-16 py-1" defaultValue={d[field]} aria-label={`${label}: ${t(`date_${field}`)}`} />
              );
              return (
                <div key={d.key} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                  <input type="hidden" name="date_key" value={d.key} />
                  <input type="hidden" name={`was_${d.key}`} value={`${d.month}-${d.day}-${d.days_before}`} />
                  <span className="min-w-60 flex-1">{label}</span>
                  <span className="flex items-center gap-1">{box("day", 31)}/{box("month", 12)}</span>
                  <span className="flex items-center gap-1">{box("days_before", 60)} {t("date_days_before")}</span>
                </div>
              );
            })}
          </section>
          <button className="btn-primary sticky bottom-24 self-start shadow-lg lg:bottom-4">{t("save")}</button>
        </form>
      ) : list}
      <p className="text-xs text-slate-500">{t("note")}</p>
    </div>
  );
}
