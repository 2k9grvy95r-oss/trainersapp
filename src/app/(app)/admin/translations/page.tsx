import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { importTranslations, saveTranslation } from "./actions";

const PAGE_SIZE = 25;
const FILTERS = ["all", "missing", "edited"] as const;
type Texts = Record<string, { text: string | null; default: string | null }>;
type Row = { desc_id: string; texts: Texts };
type Problem = { id: string; lang: string; error: "syntax" | "names"; names: string[] };

// Admin: every screen text of the app, per reference (desc_id) and language.
export default async function TranslationsPage({ searchParams }: PageProps<"/admin/translations">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(sp.q).trim().slice(0, 100);
  const filter = (FILTERS as readonly string[]).includes(one(sp.f)) ? one(sp.f) : "all";
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const t = await getTranslations("translations");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const [{ data: langs }, { data: list }] = await Promise.all([
    supabase.from("language").select("code, name").order("sort"),
    supabase.rpc("admin_translations", { p_query: q, p_filter: filter, p_offset: (page - 1) * PAGE_SIZE, p_limit: PAGE_SIZE }),
  ]);
  const languages = (langs ?? []) as { code: string; name: string }[];
  const { total, rows } = (list ?? { total: 0, rows: [] }) as { total: number; rows: Row[] };
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => `/admin/translations?${new URLSearchParams({ ...(q ? { q } : {}), ...(filter !== "all" ? { f: filter } : {}), page: String(p) })}`;
  const here = link(page);

  const msg = one(sp.msg);
  let problems: Problem[] = [];
  try {
    problems = JSON.parse(one(sp.bad) || "[]") as Problem[];
  } catch {}
  const problemText = problems
    .map((p) => (p.error === "syntax" ? t("errorSyntax", { id: p.id, lang: p.lang }) : t("errorNames", { id: p.id, lang: p.lang, names: p.names.join(", ") })))
    .join(" · ");
  const isError = msg === "error" || msg === "badFile" || msg === "rejected";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className="text-sm text-brand hover:underline">← {t("back")}</Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
        <p className="mt-1 text-xs text-slate-500">{t("placeholderHelp", { example: "{naam}", tag: "<b>…</b>" })}</p>
      </div>

      {msg && (
        <p role={isError ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm ${isError ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
          {msg === "saved" && t("saved")}
          {msg === "imported" && t("imported", { count: Number(one(sp.n)) || 0 })}
          {msg === "rejected" && (
            <>
              {one(sp.n) && <>{t("imported", { count: Number(one(sp.n)) || 0 })} </>}
              {t("rejected", { list: problemText })}
            </>
          )}
          {msg === "badFile" && t("badFile")}
          {msg === "error" && t("error")}
        </p>
      )}

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">📊 {t("excel")}</h2>
        <p className="text-sm text-slate-600">{t("excelHelp")}</p>
        <div className="flex flex-wrap gap-2">
          <a href="/admin/translations/export" className="btn-primary">{t("download")}</a>
          <a href="/admin/translations/export?missing=1" className="btn-secondary">{t("downloadMissing")}</a>
        </div>
        <form action={importTranslations} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="label">{t("upload")}</span>
            <input type="file" name="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="input" />
          </label>
          <button className="btn-secondary">{t("uploadButton")}</button>
        </form>
      </section>

      <form className="grid gap-2 grid-cols-1 sm:grid-cols-4">
        <input name="q" defaultValue={q} placeholder={t("search")} className="input sm:col-span-2" />
        <select name="f" defaultValue={filter} className="input">
          <option value="all">{t("filterAll")}</option>
          <option value="missing">{t("filterMissing")}</option>
          <option value="edited">{t("filterEdited")}</option>
        </select>
        <button className="btn-primary">{t("filter")}</button>
      </form>
      <p className="text-sm text-slate-600">{t("count", { count: total })}</p>

      {!rows.length && <p className="card text-slate-600">{t("none")}</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const edited = languages.some((l) => (row.texts[l.code]?.text ?? null) !== (row.texts[l.code]?.default ?? null));
          return (
            <li key={row.desc_id} className="card">
              <form action={saveTranslation} className="flex flex-col gap-2">
                <input type="hidden" name="desc_id" value={row.desc_id} />
                <input type="hidden" name="from" value={here} />
                <div className="flex flex-wrap items-center gap-2">
                  <code className="break-all text-sm font-semibold text-slate-700">{row.desc_id}</code>
                  {edited && <span className="chip">{t("edited")}</span>}
                </div>
                {languages.map((l) => {
                  const cell = row.texts[l.code];
                  const value = cell?.text ?? "";
                  const changed = (cell?.text ?? null) !== (cell?.default ?? null);
                  return (
                    <label key={l.code} className="flex flex-col gap-1 text-sm">
                      <span className="label">{l.code.toUpperCase()} · {l.name}</span>
                      <textarea
                        name={`text_${l.code}`}
                        defaultValue={value}
                        rows={Math.min(8, Math.max(1, Math.ceil(value.length / 70)))}
                        className={`input ${value ? "" : "border-amber-400 bg-amber-50"}`}
                      />
                      {changed && cell?.default && <span className="text-xs text-slate-500">{t("standard", { text: cell.default })}</span>}
                    </label>
                  );
                })}
                <div className="flex flex-wrap gap-2">
                  <button className="btn-primary">{t("save")}</button>
                  {edited && (
                    <button name="reset" value="1" className="btn-secondary">{t("reset")}</button>
                  )}
                </div>
              </form>
            </li>
          );
        })}
      </ul>

      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm">
          {page > 1 ? <Link className="btn-secondary" href={link(page - 1)}>{t("previous")}</Link> : <span />}
          <span>{t("page", { page, pages })}</span>
          {page < pages ? <Link className="btn-secondary" href={link(page + 1)}>{t("next")}</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
