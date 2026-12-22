import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext } from "@/lib/context";
import { Flash } from "@/components/flash";
import {
  ATTACK_DEFENSE, CARD_COLORS, CARD_TYPES, exerciseLabel, FORMS, REGULARITY, SERVES, withTranslations, type ExerciseRow,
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

  const [{ data, count, error }, { current }] = await Promise.all([query, getCurrentContext(supabase)]);
  // Players and parents look cards up; making new ones is for who gives or plans training.
  const mayAdd = !!current && current.hat !== "player" && current.hat !== "parent";
  const rows = await withTranslations(supabase, (data ?? []) as ExerciseRow[], locale);
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  const link = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (one(v) && k !== "page" && k !== "msg") params.set(k, one(v));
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

  // Quick chips per card type keep the other filters.
  const typeLink = (value: string) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (one(v) && k !== "page" && k !== "type" && k !== "msg") params.set(k, one(v));
    if (value) params.set("type", value);
    const qs = params.toString();
    return qs ? `/exercises?${qs}` : "/exercises";
  };
  const activeFilters = [ad, form, reg, serve].filter(Boolean).length + (baseOnly ? 1 : 0) + (mine ? 1 : 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="page-sub">{t("count", { count: count ?? 0 })}</p>
        </div>
        {mayAdd && <Link href="/exercises/new" className="btn-primary shrink-0">＋ {t("new")}</Link>}
      </div>

      <form className="flex flex-col gap-2" action="/exercises">
        {type && <input type="hidden" name="type" value={type} />}
        <div className="card flex items-center gap-2 py-2 pr-2">
          <span aria-hidden className="text-slate-400">🔍</span>
          <input
            name="q"
            defaultValue={q}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent py-1 text-base outline-none"
            type="search"
          />
          <button className="btn-primary px-3 py-1.5 text-sm">{t("apply")}</button>
        </div>
        <details className="card py-2" open={activeFilters > 0}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-600">
            {t("filters")}
            {activeFilters > 0 ? ` · ${activeFilters}` : ""}
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {select("ad", ad, ATTACK_DEFENSE, "attackDefense")}
            {select("form", form, FORMS, "form")}
            {select("reg", reg, REGULARITY, "regularity")}
            {select("serve", serve, SERVES, "serve")}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-1">
              <input type="checkbox" name="base" value="1" defaultChecked={baseOnly} /> {t("baseOnly")}
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" name="mine" value="1" defaultChecked={mine} /> {t("mineOnly")}
            </label>
          </div>
        </details>
      </form>

      <nav className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        <Link href={typeLink("")} className={`chip ${!type ? "chip-on" : ""}`}>
          {t("allTypes")}
        </Link>
        {CARD_TYPES.map((c) => (
          <Link
            key={c}
            href={typeLink(c)}
            className={`chip ${type === c ? `${CARD_COLORS[c]} ring-2 ring-slate-900` : ""}`}
          >
            <span className={`h-2.5 w-2.5 rounded-full ${CARD_COLORS[c]}`} aria-hidden />
            {te(`cardType.${c}`)}
          </Link>
        ))}
      </nav>

      <Flash msg={one(sp.msg)} />
      {error && <p className="text-red-700">{error.message}</p>}

      <ul className="flex flex-col gap-2">
        {rows.map((e) => (
          <li key={e.id}>
            <Link href={`/exercises/${e.id}`} className="card flex items-center gap-3 p-3">
              <span className={`grid h-12 min-w-12 shrink-0 place-items-center rounded-xl px-1 font-black ${CARD_COLORS[e.card_type] ?? ""}`}>
                {exerciseLabel(e)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{e.instruction ?? e.ball_paths_text?.split("\n")[0] ?? e.title}</p>
                <div className="truncate text-xs text-slate-500">
                  {[
                    te(`cardType.${e.card_type}`),
                    e.attack_defense && te(`attackDefense.${e.attack_defense}`),
                    e.form && te(`form.${e.form}`),
                    e.regularity && te(`regularity.${e.regularity}`),
                  ].filter(Boolean).join(" · ")}
                </div>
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
