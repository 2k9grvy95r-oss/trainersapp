import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CardBadge } from "@/components/card-badge";
import { exerciseLabel } from "@/lib/exercises";
import { addSuggestedExercise } from "@/app/(app)/trainings/actions";
import { brusselsToday } from "@/lib/live";

type Analysis = {
  aspects: { aspect: string; avg: number; before: number | null; count: number }[];
  hard_exercises: { id: string; label: string; card_type: string; avg: number; count: number }[];
  strong_exercises: { id: string; label: string; card_type: string; avg: number }[];
  focus: { code: string; weight: number; reasons: { reason: string; detail: string }[] }[];
  work_points: { text: string; day: string; source: string }[];
};
type Suggestion = {
  exercise_id: string;
  number: number | null;
  variant: string | null;
  title: string | null;
  card_type: string;
  level: number | null;
  focus: string;
};
type Focus = { code: string; name_nl: string; name_fr: string; name_en: string };

export function focusName(f: Focus | undefined, locale: string, code: string) {
  if (!f) return code;
  return (locale === "fr" ? f.name_fr : locale === "en" ? f.name_en : f.name_nl) || f.name_nl;
}

// "Analyse en voorstellen": strengths and work points over 3 months, and cards to train them.
export async function PlayerAnalysis({ supabase, playerId, staff }: { supabase: SupabaseClient; playerId: string; staff: boolean }) {
  const t = await getTranslations("analysis");
  const tm = await getTranslations("matches");
  const tg = await getTranslations("tags");
  // "return:9/22" → "return: 9 van 22 fout in getagde partijen"
  const tagReason = (detail: string) => {
    const [stroke, counts] = detail.split(":");
    const [errors, played] = (counts ?? "").split("/").map(Number);
    return tg("analysisReason", { stroke: tg(`stroke.${stroke}`), errors: errors || 0, played: played || 0 });
  };
  const locale = await getLocale();
  const format = await getFormatter();
  const [{ data, error }, { data: suggestions }, { data: areas }] = await Promise.all([
    supabase.rpc("player_analysis", { p_player: playerId }),
    supabase.rpc("suggest_exercises", { p_players: [playerId], p_limit: 8 }),
    supabase.from("focus_area").select("code, name_nl, name_fr, name_en"),
  ]);
  if (error || !data) return null;
  const a = data as Analysis;
  const focusMap = new Map(((areas ?? []) as Focus[]).map((f) => [f.code, f]));
  const fname = (code: string) => focusName(focusMap.get(code), locale, code);
  const list = (suggestions ?? []) as Suggestion[];

  // Upcoming trainings of the player's groups that this user can change.
  let trainings: { id: string; date: string; name: string }[] = [];
  if (staff && list.length) {
    const today = brusselsToday();
    const { data: groups } = await supabase.from("group_member").select("group_id").eq("player_id", playerId);
    const ids = (groups ?? []).map((g) => g.group_id as string);
    if (ids.length) {
      const { data: rows } = await supabase
        .from("training")
        .select("id, date, status, training_group(name)")
        .in("group_id", ids)
        .gte("date", today)
        .neq("status", "cancelled")
        .order("date")
        .limit(6);
      const checks = await Promise.all(
        (rows ?? []).map(async (r) => ({ r, ok: (await supabase.rpc("can_edit_training", { p_training: r.id })).data })),
      );
      trainings = checks
        .filter((c) => c.ok)
        .map(({ r }) => ({ id: r.id, date: r.date, name: (r.training_group as unknown as { name: string } | null)?.name ?? "" }));
    }
  }

  const empty = !a.aspects.length && !a.focus.length && !a.hard_exercises.length && !a.work_points.length;
  const trend = (now: number, before: number | null) =>
    before == null ? "" : now > before + 0.2 ? " ↗" : now < before - 0.2 ? " ↘" : " →";

  return (
    <section id="analysis" className="card flex flex-col gap-3">
      <h2 className="font-semibold">{t("title")}</h2>
      <p className="text-xs text-slate-500">{t("help")}</p>
      {empty ? (
        <p className="text-sm text-slate-600">{t("empty")}</p>
      ) : (
        <>
          {a.aspects.length > 0 && (
            <div className="flex flex-col gap-1">
              {[...a.aspects]
                .sort((x, y) => y.avg - x.avg)
                .map((x) => (
                  <div key={x.aspect} className="flex items-center gap-2 text-sm">
                    <span className="w-24 shrink-0">{tm(`aspect.${x.aspect}`)}</span>
                    <span className="h-2 flex-1 rounded bg-slate-100">
                      <span
                        className={`block h-2 rounded ${x.avg >= 3.5 ? "bg-emerald-500" : x.avg >= 2.5 ? "bg-amber-400" : "bg-red-500"}`}
                        style={{ width: `${(x.avg / 5) * 100}%` }}
                      />
                    </span>
                    <span className="w-16 shrink-0 text-right tabular-nums">
                      {x.avg.toFixed(1)}★{trend(x.avg, x.before)}
                    </span>
                  </div>
                ))}
              <p className="text-xs text-slate-500">{t("trendHelp")}</p>
            </div>
          )}

          {a.focus.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold">{t("focus")}</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {a.focus.map((f) => (
                  <li key={f.code}>
                    <span className="font-medium">🎯 {fname(f.code)}</span>
                    <span className="text-slate-600">
                      {" "}
                      ·{" "}
                      {f.reasons
                        .slice(0, 3)
                        .map((r) =>
                          r.reason === "work_point"
                            ? `“${r.detail}”`
                            : r.reason === "match_tags"
                              ? tagReason(r.detail)
                              : r.reason === "weak_aspect"
                              ? t("weakAspect", { aspect: tm(`aspect.${r.detail}`) })
                              : t("hardCard", { card: r.detail }),
                        )
                        .join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(a.hard_exercises.length > 0 || a.strong_exercises.length > 0) && (
            <div className="grid gap-2 text-sm grid-cols-1 sm:grid-cols-2">
              {a.hard_exercises.length > 0 && (
                <div>
                  <h3 className="font-semibold">{t("hard")}</h3>
                  <ul className="flex flex-wrap gap-1">
                    {a.hard_exercises.map((e) => (
                      <li key={e.id}>
                        <Link href={`/exercises/${e.id}`} title={`${e.avg}★`}>
                          <CardBadge type={e.card_type} label={`${e.label} · ${e.avg}★`} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {a.strong_exercises.length > 0 && (
                <div>
                  <h3 className="font-semibold">{t("strong")}</h3>
                  <ul className="flex flex-wrap gap-1">
                    {a.strong_exercises.map((e) => (
                      <li key={e.id}>
                        <Link href={`/exercises/${e.id}`}>
                          <CardBadge type={e.card_type} label={`${e.label} · ${e.avg}★`} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {a.work_points.length > 0 && (
            <div className="text-sm">
              <h3 className="font-semibold">{t("workPoints")}</h3>
              <ul className="list-disc pl-5 text-slate-700">
                {a.work_points.map((w, i) => (
                  <li key={i}>
                    {w.text} <span className="text-xs text-slate-500">· {format.dateTime(new Date(w.day), { dateStyle: "short" })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {list.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t("suggestions")}</h3>
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {list.map((s) => (
              <li key={s.exercise_id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <Link href={`/exercises/${s.exercise_id}`} className="flex items-center gap-2 hover:text-brand">
                  <CardBadge type={s.card_type} label={exerciseLabel(s)} />
                  <span className="text-slate-600">{s.focus === "hard_exercise" ? t("easierVariant") : fname(s.focus)}</span>
                </Link>
                {trainings.length > 0 && (
                  <form action={addSuggestedExercise} className="flex gap-1">
                    <input type="hidden" name="exercise_id" value={s.exercise_id} />
                    <select name="training_id" aria-label={t("addToTraining")} className="input py-1 text-xs">
                      {trainings.map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {format.dateTime(new Date(tr.date), { dateStyle: "short" })} · {tr.name}
                        </option>
                      ))}
                    </select>
                    <button className="text-xs text-brand hover:underline">{t("addToTraining")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
