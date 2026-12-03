import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { drawingUrl } from "@/lib/env";
import { CardBadge } from "@/components/card-badge";
import { exerciseLabel, withTranslations, type ExerciseRow } from "@/lib/exercises";
import { rateDifficulty, toggleFavorite } from "./actions";

type BallPath = {
  position: number;
  section: string | null;
  step: number | null;
  player: string | null;
  stroke: string | null;
  direction: string | null;
  raw: string;
  parsed: boolean;
};

export default async function ExercisePage({ params }: PageProps<"/exercises/[id]">) {
  const { id } = await params;
  const t = await getTranslations("exercise");
  const te = await getTranslations("enums");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const { data } = await supabase.from("exercise").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const [exercise] = await withTranslations(supabase, [data as ExerciseRow], locale);

  const baseId = exercise.base_exercise_id ?? exercise.id;
  const [{ data: paths }, { data: family }, { data: base }, { data: stats }, { data: mine }, { data: fav }] =
    await Promise.all([
      supabase.from("ball_path").select("*").eq("exercise_id", id).order("position"),
      supabase.from("exercise").select("id, number, variant, title").or(`id.eq.${baseId},base_exercise_id.eq.${baseId}`)
        .order("variant", { nullsFirst: true }),
      exercise.base_exercise_id
        ? supabase.from("exercise").select("drawing_path").eq("id", exercise.base_exercise_id).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from("exercise_difficulty_stats").select("avg_stars, ratings").eq("exercise_id", id).maybeSingle(),
      supabase.from("exercise_difficulty").select("stars").eq("exercise_id", id).eq("user_id", user!.id).maybeSingle(),
      supabase.from("exercise_favorite").select("exercise_id").eq("exercise_id", id).eq("user_id", user!.id).maybeSingle(),
    ]);

  // A variant shows the drawing of its base card.
  const drawing = drawingUrl(exercise.drawing_path ?? (base as { drawing_path: string | null } | null)?.drawing_path);
  const ballPaths = (paths ?? []) as BallPath[];
  // When translated, show the translated text instead of the Dutch parsed steps.
  const showParsed = locale === "nl" || exercise.untranslated;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/exercises" className="text-sm text-slate-600">← {t("back")}</Link>

      <div className="flex items-center gap-3">
        <CardBadge type={exercise.card_type} label={exerciseLabel(exercise)} />
        <h1 className="text-xl font-bold">
          {exercise.title ?? te(`cardType.${exercise.card_type}`)}
        </h1>
        <form action={toggleFavorite} className="ml-auto">
          <input type="hidden" name="exercise_id" value={exercise.id} />
          <button className="text-2xl" aria-label={t("favorite")} title={t("favorite")}>
            {fav ? "★" : "☆"}
          </button>
        </form>
      </div>
      {exercise.untranslated && (
        <p className="w-fit rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{t("notTranslated")}</p>
      )}

      <div className="flex flex-wrap gap-2 text-sm">
        {[
          exercise.attack_defense && te(`attackDefense.${exercise.attack_defense}`),
          exercise.form && te(`form.${exercise.form}`),
          exercise.regularity && te(`regularity.${exercise.regularity}`),
          ...exercise.serves.map((s) => te(`serve.${s}`)),
          exercise.level && t("level", { level: exercise.level }),
          exercise.duration_min && t("duration", { min: exercise.duration_min }),
        ]
          .filter(Boolean)
          .map((label) => (
            <span key={String(label)} className="rounded-full bg-slate-200 px-2 py-0.5">{label}</span>
          ))}
      </div>

      {drawing && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={drawing} alt={t("drawingAlt", { label: exerciseLabel(exercise) })} className="card w-full max-w-xl p-2" />
      )}

      {(family?.length ?? 0) > 1 && (
        <section className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{t("variants")}</span>
          {family!.map((f) => (
            <Link
              key={f.id}
              href={`/exercises/${f.id}`}
              className={`rounded-md border px-2 py-1 text-sm ${f.id === exercise.id ? "border-brand bg-brand text-white" : "border-slate-300 bg-white"}`}
            >
              {exerciseLabel(f)}
            </Link>
          ))}
        </section>
      )}

      {exercise.variation_text && (
        <section className="card">
          <h2 className="font-semibold">{t("variation")}</h2>
          <p>{exercise.variation_text}</p>
          <Link href="/guide#variations" className="text-sm text-brand underline">
            {t("whichVariant")}
          </Link>
        </section>
      )}

      <section className="card">
        <h2 className="mb-2 font-semibold">{exercise.card_type === "warmup" ? t("program") : t("ballPaths")}</h2>
        {showParsed && ballPaths.length > 0 ? (
          <ol className="flex flex-col gap-1">
            {ballPaths.map((p, i) => (
              <li key={p.position}>
                {p.section && p.section !== ballPaths[i - 1]?.section && (
                  <div className="mt-2 text-sm font-semibold">{t("alternative", { section: p.section })}</div>
                )}
                {p.parsed ? (
                  <div className="flex items-baseline gap-2">
                    <span className="w-6 text-right font-mono text-sm">{p.step}.</span>
                    {p.player && (
                      <span className={`rounded px-1.5 text-xs font-bold text-white ${p.player === "A" ? "bg-red-600" : "bg-blue-600"}`}>
                        {p.player}
                      </span>
                    )}
                    <span className="font-medium">{p.stroke}</span>
                    {p.direction && <span className="text-slate-600">→ {p.direction}</span>}
                  </div>
                ) : (
                  <div className="text-slate-700">{p.raw}</div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="whitespace-pre-line">{exercise.ball_paths_text}</p>
        )}
        {exercise.repeat_from && (
          <p className="mt-2 text-sm text-slate-600">{t("repeatFrom", { from: exercise.repeat_from })}</p>
        )}
      </section>

      {exercise.instruction && (
        <section className="card">
          <h2 className="font-semibold">{t("instruction")}</h2>
          <p className="whitespace-pre-line">{exercise.instruction}</p>
        </section>
      )}
      {exercise.remarks && (
        <section className="card">
          <h2 className="font-semibold">{t("remarks")}</h2>
          <p className="whitespace-pre-line">{exercise.remarks}</p>
        </section>
      )}

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("difficulty")}</h2>
        <form action={rateDifficulty} className="flex items-center gap-1">
          <input type="hidden" name="exercise_id" value={exercise.id} />
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              name="stars"
              value={n}
              className={`text-2xl ${mine && n <= mine.stars ? "text-amber-500" : "text-slate-300"}`}
              aria-label={t("stars", { n })}
            >
              ★
            </button>
          ))}
        </form>
        <p className="text-sm text-slate-600">
          {stats ? t("average", { avg: stats.avg_stars, count: stats.ratings }) : t("noRatings")}
        </p>
      </section>
    </div>
  );
}
