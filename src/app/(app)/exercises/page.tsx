import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { CardBadge } from "@/components/card-badge";
import {
  ATTACK_DEFENSE, CARD_TYPES, exerciseLabel, FORMS, REGULARITY, SERVES, withTranslations, type ExerciseRow,
} from "@/lib/exercises";

const PAGE_SIZE = 40;

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function ExercisesPage({ searchParams }: PageProps<"/exercises">) {
  const sp: Search = await searchParams;
  const t = await getTranslations("exercises");
  const te = await getTranslations("enums");
  const locale = await getLocale();
  const { supabase } = await requireUser();

  const q = one(sp.q).trim();
  const type = one(sp.type);
  const ad = one(sp.ad);
  const form = one(sp.form);
  const reg = one(sp.reg);
  const serve = one(sp.serve);
  const baseOnly = one(sp.base) === "1";
  const mine = one(sp.mine) === "1";
  const page = Math.max(1, Number(one(sp.page)) || 1);

  let query = supabase
    .from("exercise")
    .select("id, owner_id, number, variant, card_type, title, attack_defense, form, regularity, serves, instruction, ball_paths_text, drawing_path", { count: "exact" })
    .eq("active", true)
    .order("number", { ascending: true, nullsFirst: false })
    .order("variant", { ascending: true, nullsFirst: true })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  if (q) {
    const numberMatch = q.match(/^(\d+)([a-d])?$/i);
    if (numberMatch) {
      query = query.eq("number", Number(numberMatch[1]));
      if (numberMatch[2]) query = query.eq("variant", numberMatch[2].toLowerCase());
    } else {
      const safe = q.replace(/[,()%*\\]/g, " ");
      query = query.or(
        `ball_paths_text.ilike.%${safe}%,instruction.ilike.%${safe}%,remarks.ilike.%${safe}%,title.ilike.%${safe}%,variation_text.ilike.%${safe}%`,
      );
    }
  }
  if ((CARD_TYPES as readonly string[]).includes(type)) query = query.eq("card_type", type);
  if ((ATTACK_DEFENSE as readonly string[]).includes(ad)) query = query.eq("attack_defense", ad);
  if ((FORMS as readonly string[]).includes(form)) query = query.eq("form", form);
  if ((REGULARITY as readonly string[]).includes(reg)) query = query.eq("regularity", reg);
  if ((SERVES as readonly string[]).includes(serve)) query = query.contains("serves", [serve]);
  if (baseOnly) query = query.is("variant", null);
  if (mine) query = query.not("owner_id", "is", null);

  const { data, count, error } = await query;
  const rows = await withTranslations(supabase, (data ?? []) as ExerciseRow[], locale);
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  const link = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (one(v) && k !== "page") params.set(k, one(v));
    params.set("page", String(p));
    return `/exercises?${params}`;
  };

  const select = (name: string, value: string, options: readonly string[], group: string) => (
    <select name={name} defaultValue={value} className="input py-1 text-sm">
      <option value="">{t(`filter.${name}`)}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {te(`${group}.${o}`)}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>

      <form className="card flex flex-col gap-2" action="/exercises">
        <input name="q" defaultValue={q} placeholder={t("searchPlaceholder")} className="input" type="search" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {select("type", type, CARD_TYPES, "cardType")}
          {select("ad", ad, ATTACK_DEFENSE, "attackDefense")}
          {select("form", form, FORMS, "form")}
          {select("reg", reg, REGULARITY, "regularity")}
          {select("serve", serve, SERVES, "serve")}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="checkbox" name="base" value="1" defaultChecked={baseOnly} /> {t("baseOnly")}
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" name="mine" value="1" defaultChecked={mine} /> {t("mineOnly")}
          </label>
          <button className="btn-primary ml-auto py-1">{t("apply")}</button>
        </div>
      </form>

      {error && <p className="text-red-700">{error.message}</p>}
      <p className="text-sm text-slate-600">{t("count", { count: count ?? 0 })}</p>

      <ul className="flex flex-col gap-2">
        {rows.map((e) => (
          <li key={e.id}>
            <Link href={`/exercises/${e.id}`} className="card flex items-start gap-3 hover:border-brand">
              <CardBadge type={e.card_type} label={exerciseLabel(e)} />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-slate-600">
                  {[
                    te(`cardType.${e.card_type}`),
                    e.attack_defense && te(`attackDefense.${e.attack_defense}`),
                    e.form && te(`form.${e.form}`),
                    e.regularity && te(`regularity.${e.regularity}`),
                  ].filter(Boolean).join(" · ")}
                </div>
                <p className="truncate">{e.instruction ?? e.ball_paths_text?.split("\n")[0]}</p>
              </div>
            </Link>
          </li>
        ))}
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
