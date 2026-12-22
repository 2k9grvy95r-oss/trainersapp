import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { addHoliday, fetchHolidaysNow, removeHoliday } from "./actions";

type Row = { id: string; kind: "public" | "school"; community: string; starts_on: string; ends_on: string; name_nl: string; name_fr: string | null; name_en: string | null; manual: boolean };

// Admin: the public and school holidays the trainers can skip when planning a series.
export default async function HolidaysPage({ searchParams }: PageProps<"/admin/holidays">) {
  const sp = await searchParams;
  const t = await getTranslations("holidays");
  const tr = await getTranslations("recurrence");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();
  const from = new Date();
  from.setUTCMonth(from.getUTCMonth() - 1);
  const { data } = await supabase
    .from("holiday")
    .select("id, kind, community, starts_on, ends_on, name_nl, name_fr, name_en, manual")
    .gte("ends_on", from.toISOString().slice(0, 10))
    .order("starts_on")
    .limit(500);
  const rows = (data ?? []) as Row[];
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const name = (r: Row) => (locale === "fr" ? r.name_fr : locale === "en" ? r.name_en : null) || r.name_nl;
  const community = (c: string) => (c === "all" ? t("allBelgium") : tr(`community_${c}`));
  const label = "flex flex-col gap-1 text-sm font-medium";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className="text-sm text-brand hover:underline">
          ← {t("back")}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("help")}</p>
      </div>
      <Flash msg={sp.msg} />
      <form action={fetchHolidaysNow} className="card flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">{t("source")}</p>
        <button className="btn-primary">{t("fetchNow")}</button>
      </form>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("list", { count: rows.length })}</h2>
        {rows.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span>
                  <span className="font-medium">{r.starts_on === r.ends_on ? day(r.starts_on) : `${day(r.starts_on)} – ${day(r.ends_on)}`}</span>
                  <span> · {name(r)}</span>
                  <span className="text-xs text-slate-500">
                    {" "}
                    · {r.kind === "public" ? t("public") : t("school")} · {community(r.community)}
                    {r.manual && ` · ${t("manual")}`}
                  </span>
                </span>
                {r.manual && (
                  <form action={removeHoliday} data-confirm>
                    <input type="hidden" name="id" value={r.id} />
                    <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("none")}</p>
        )}
      </section>

      <form action={addHoliday} className="card grid gap-3 grid-cols-1 sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">{t("addTitle")}</h2>
        <label className={label}>
          {t("from")}
          <input name="starts_on" type="date" required className="input" />
        </label>
        <label className={label}>
          {t("to")}
          <input name="ends_on" type="date" className="input" />
        </label>
        <label className={`${label} sm:col-span-2`}>
          {t("name")}
          <input name="name" required maxLength={120} className="input" />
        </label>
        <label className={label}>
          {t("kind")}
          <select name="kind" className="input" defaultValue="school">
            <option value="school">{t("school")}</option>
            <option value="public">{t("public")}</option>
          </select>
        </label>
        <label className={label}>
          {t("community")}
          <select name="community" className="input" defaultValue="fr">
            <option value="all">{t("allBelgium")}</option>
            <option value="nl">{tr("community_nl")}</option>
            <option value="fr">{tr("community_fr")}</option>
            <option value="de">{tr("community_de")}</option>
          </select>
        </label>
        <button className="btn-primary sm:col-span-2 sm:justify-self-start">{t("add")}</button>
      </form>
    </div>
  );
}
