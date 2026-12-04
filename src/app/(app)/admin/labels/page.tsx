import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { CardBadge } from "@/components/card-badge";
import { CARD_TYPES, exerciseLabel } from "@/lib/exercises";
import { decideLabels, regenerateLabels } from "./actions";

const PAGE_SIZE = 40;
type Row = {
  exercise_id: string;
  level: number | null;
  duration_min: number | null;
  theme_codes: string[];
  exercise: { id: string; number: number | null; variant: string | null; title: string | null; card_type: string; ball_paths_text: string | null } | null;
};

// Admin: proposed level, duration and themes for the shared exercise bank.
export default async function LabelsPage({ searchParams }: PageProps<"/admin/labels">) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const t = await getTranslations("labels");
  const tc = await getTranslations("enums");
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const [{ data, count }, { data: themes }, ...perType] = await Promise.all([
    supabase
      .from("exercise_label_proposal")
      .select("exercise_id, level, duration_min, theme_codes, exercise!inner(id, number, variant, title, card_type, ball_paths_text)", { count: "exact" })
      .eq("status", "pending")
      .order("number", { referencedTable: "exercise", ascending: true })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
    supabase.from("theme").select("code, name_nl, name_fr, name_en"),
    ...CARD_TYPES.map((c) =>
      supabase.from("exercise_label_proposal").select("exercise_id, exercise!inner(card_type)", { count: "exact", head: true })
        .eq("status", "pending").eq("exercise.card_type", c),
    ),
  ]);
  const rows = ((data ?? []) as unknown as Row[]).sort((a, b) => (a.exercise?.number ?? 0) - (b.exercise?.number ?? 0) || (a.exercise?.variant ?? "").localeCompare(b.exercise?.variant ?? ""));
  const themeName = new Map(((themes ?? []) as { code: string; name_nl: string; name_fr: string | null; name_en: string | null }[])
    .map((th) => [th.code, (locale === "fr" ? th.name_fr : locale === "en" ? th.name_en : null) ?? th.name_nl]));
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className="text-sm text-brand hover:underline">← {t("back")}</Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <Flash msg={sp.msg} />

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("bulk")}</h2>
        <ul className="flex flex-col gap-2">
          {CARD_TYPES.map((c, i) => {
            const n = perType[i]?.count ?? 0;
            if (!n) return null;
            return (
              <li key={c} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{tc(`cardType.${c}`)}: {t("pending", { count: n })}</span>
                <span className="flex gap-2">
                  <form action={decideLabels}>
                    <input type="hidden" name="card_type" value={c} />
                    <input type="hidden" name="accept" value="1" />
                    <button className="btn-primary px-3 py-1 text-sm">{t("acceptAll")}</button>
                  </form>
                  <form action={decideLabels}>
                    <input type="hidden" name="card_type" value={c} />
                    <input type="hidden" name="accept" value="0" />
                    <button className="btn-secondary px-3 py-1 text-sm">{t("rejectAll")}</button>
                  </form>
                </span>
              </li>
            );
          })}
        </ul>
        {!count && <p className="text-sm text-slate-600">✓ {t("nothingPending")}</p>}
        <form action={regenerateLabels}>
          <button className="text-xs text-slate-600 underline">{t("regenerate")}</button>
        </form>
      </section>

      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.exercise_id} className="card flex flex-wrap items-start justify-between gap-2">
              <Link href={`/exercises/${r.exercise_id}`} className="flex min-w-0 flex-1 items-start gap-2">
                {r.exercise && <CardBadge type={r.exercise.card_type} label={exerciseLabel(r.exercise)} />}
                <span className="min-w-0 text-sm">
                  <span className="font-medium">
                    {r.level ? "★".repeat(r.level) : "—"} · {t("minutes", { min: r.duration_min ?? 0 })}
                  </span>
                  <span className="block text-slate-600">{r.theme_codes.map((c) => themeName.get(c) ?? c).join(", ") || "—"}</span>
                  <span className="line-clamp-1 text-xs text-slate-500">{r.exercise?.ball_paths_text}</span>
                </span>
              </Link>
              <span className="flex gap-2">
                <form action={decideLabels}>
                  <input type="hidden" name="exercise_id" value={r.exercise_id} />
                  <input type="hidden" name="accept" value="1" />
                  <input type="hidden" name="page" value={page} />
                  <button className="btn-primary px-3 py-1 text-sm">✓</button>
                </form>
                <form action={decideLabels}>
                  <input type="hidden" name="exercise_id" value={r.exercise_id} />
                  <input type="hidden" name="accept" value="0" />
                  <input type="hidden" name="page" value={page} />
                  <button className="btn-secondary px-3 py-1 text-sm">✕</button>
                </form>
              </span>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm">
          {page > 1 ? <Link className="btn-secondary" href={`/admin/labels?page=${page - 1}`}>{t("previous")}</Link> : <span />}
          <span>{t("page", { page, pages })}</span>
          {page < pages ? <Link className="btn-secondary" href={`/admin/labels?page=${page + 1}`}>{t("next")}</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
