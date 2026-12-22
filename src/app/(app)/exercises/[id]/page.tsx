import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { drawingUrl } from "@/lib/env";
import { BoardView } from "@/components/tactic-board";
import { isEmptyBoard, parseBoard } from "@/lib/board";
import { CardBadge } from "@/components/card-badge";
import { exerciseLabel, withTranslations, type ExerciseRow } from "@/lib/exercises";
import { addVideo, rateDifficulty, removeVideo, reviewTranslation, toggleFavorite } from "./actions";
import { Flash } from "@/components/flash";
import { embedUrl } from "@/lib/video";
import { ZoomImage } from "@/components/zoom-image";
import { PopupButton } from "@/components/popup-button";
import { strokesOf } from "@/lib/technique";
import { ExerciseAnimation } from "@/components/exercise-animation";
import { animatableSections } from "@/lib/exercise-animation";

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

export default async function ExercisePage({ params, searchParams }: PageProps<"/exercises/[id]">) {
  const { msg } = await searchParams;
  const { id } = await params;
  const t = await getTranslations("exercise");
  const te = await getTranslations("enums");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const { data } = await supabase.from("exercise").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const [exercise] = await withTranslations(supabase, [data as ExerciseRow], locale);

  const baseId = exercise.base_exercise_id ?? exercise.id;
  const [{ data: paths }, { data: family }, { data: base }, { data: stats }, { data: mine }, { data: fav }, { data: videos }, { data: canEdit }] =
    await Promise.all([
      supabase.from("ball_path").select("*").eq("exercise_id", id).order("position"),
      supabase.from("exercise").select("id, number, variant, title, variation_text").or(`id.eq.${baseId},base_exercise_id.eq.${baseId}`)
        .order("variant", { nullsFirst: true }),
      exercise.base_exercise_id
        ? supabase.from("exercise").select("drawing_path").eq("id", exercise.base_exercise_id).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from("exercise_difficulty_stats").select("avg_stars, ratings").eq("exercise_id", id).maybeSingle(),
      supabase.from("exercise_difficulty").select("stars").eq("exercise_id", id).eq("user_id", user!.id).maybeSingle(),
      supabase.from("exercise_favorite").select("exercise_id").eq("exercise_id", id).eq("user_id", user!.id).maybeSingle(),
      supabase.from("exercise_video").select("id, provider, provider_video_id")
        .in("exercise_id", [id, ...(exercise.base_exercise_id ? [exercise.base_exercise_id] : [])]).eq("status", "ready").order("created_at"),
      supabase.rpc("can_edit_exercise", { p_exercise: id }),
    ]);
  type Translation = { status: string; title: string | null; instruction: string | null; ball_paths_text: string | null; repeat_from: string | null; variation_text: string | null; remarks: string | null };
  const shared = !(data as { owner_id: string | null }).owner_id;
  const [{ data: translation }, { data: canReview }] =
    locale !== "nl" && shared
      ? await Promise.all([
          supabase.from("exercise_translation").select("status, title, instruction, ball_paths_text, repeat_from, variation_text, remarks")
            .eq("exercise_id", id).eq("locale", locale).maybeSingle(),
          supabase.rpc("can_review_translations"),
        ])
      : [{ data: null }, { data: false }];
  const tr = translation as Translation | null;
  // Variations of this card, as text under the drawing (the drawing itself no longer shows them).
  type Family = { id: string; number: number | null; variant: string | null; title: string | null; variation_text: string | null };
  const familyList = await withTranslations(supabase, (family ?? []) as Family[], locale);
  const dutch = data as Record<string, string | null>;
  const videoList = (videos ?? []) as { id: string; provider: string; provider_video_id: string }[];

  // A variant shows the drawing of its base card. Cards show only the table drawings
  // (crop/: without the card number and the variations table); warm-up programs show the whole sheet.
  const drawingPath = exercise.drawing_path ?? (base as { drawing_path: string | null } | null)?.drawing_path;
  const drawing = drawingUrl(drawingPath && exercise.card_type !== "warmup" ? `crop/${drawingPath}` : drawingPath);
  const ballPaths = (paths ?? []) as BallPath[];
  const strokes = exercise.card_type === "warmup" ? [] : strokesOf(ballPaths.map((p) => p.stroke));
  const tk = await getTranslations("technique");
  // Exercises made in the app carry their drawing from the board (no image).
  const own = data as { board: unknown; source: string };
  const board = parseBoard(own.board);
  const editable = !!canEdit && own.source !== "import";
  // When translated, show the translated text instead of the Dutch parsed steps.
  const showParsed = locale === "nl" || exercise.untranslated;
  // Animation of the ball paths (seen from above), for cards whose paths can be placed on the table.
  const repeatFromStep = (data as { repeat_from_step: number | null }).repeat_from_step ?? null;
  const animSections = exercise.card_type === "warmup" ? [] : animatableSections(ballPaths, repeatFromStep);
  const stepText = Object.fromEntries(
    ballPaths.map((p) => [`${p.section ?? ""}|${p.step}`, showParsed ? `${p.step}. ${p.player}: ${p.stroke} → ${p.direction}` : t("animationStep", { step: p.step ?? 0, player: p.player ?? "" })]),
  );

  return (
    <div className="flex flex-col gap-3">
      <Link href="/exercises" className="text-sm text-slate-600">← {t("back")}</Link>

      <div className="flex items-center gap-3">
        <CardBadge type={exercise.card_type} label={exerciseLabel(exercise)} />
        <h1 className="min-w-0 text-lg leading-tight font-bold">
          {exercise.title ?? te(`cardType.${exercise.card_type}`)}
        </h1>
        {(videoList.length > 0 || canEdit) && (
          <div id="videos" className="ml-auto shrink-0">
            <PopupButton
              title={t("videos")}
              closeLabel={t("closeDrawing")}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${videoList.length ? "bg-brand text-white" : "bg-slate-200 text-slate-700"}`}
              label={videoList.length ? <>▶ {t("videos")}{videoList.length > 1 ? ` (${videoList.length})` : ""}</> : <>＋ {t("videos")}</>}
            >
              {videoList.map((v) => {
                const src = embedUrl(v.provider, v.provider_video_id);
                return src ? (
                  <div key={v.id} className="flex flex-col gap-1">
                    <iframe
                      src={src}
                      title={t("videoTitle", { label: exerciseLabel(exercise) })}
                      className="aspect-video w-full rounded-lg bg-black"
                      allow="autoplay; fullscreen; picture-in-picture"
                      allowFullScreen
                    />
                    {canEdit && (
                      <form action={removeVideo} data-confirm className="self-end">
                        <input type="hidden" name="exercise_id" value={exercise.id} />
                        <input type="hidden" name="id" value={v.id} />
                        <button className="text-xs text-red-300 hover:underline">{t("removeVideo")}</button>
                      </form>
                    )}
                  </div>
                ) : null;
              })}
              {canEdit && (
                <form action={addVideo} className="flex flex-col gap-2 rounded-xl bg-white p-3">
                  <input type="hidden" name="exercise_id" value={exercise.id} />
                  <input name="url" type="url" required placeholder="https://youtu.be/…" aria-label={t("videoLink")} className="input" />
                  <button className="btn-primary">{t("addVideo")}</button>
                  <p className="text-xs text-slate-500">{t("videoHelp")}</p>
                </form>
              )}
            </PopupButton>
          </div>
        )}
        <form action={toggleFavorite} className={videoList.length > 0 || canEdit ? "" : "ml-auto"}>
          <input type="hidden" name="exercise_id" value={exercise.id} />
          <button className="flex h-10 w-10 items-center justify-center text-2xl" aria-label={t("favorite")} title={t("favorite")}>
            {fav ? "★" : "☆"}
          </button>
        </form>
      </div>
      <Flash msg={msg} />
      {editable && (
        <Link href={`/exercises/${exercise.id}/edit`} className="btn-secondary self-start text-sm">
          ✎ {t("edit")}
        </Link>
      )}
      {exercise.untranslated && (
        <p className="w-fit rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{t("notTranslated")}</p>
      )}
      {tr?.status === "machine" && (
        <p className="w-fit rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-900">{t("machineTranslated")}</p>
      )}

      <div className="flex flex-wrap gap-1.5 text-xs">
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
            <span key={String(label)} className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-700">{label}</span>
          ))}
      </div>

      <div className="grid gap-3 grid-cols-1 md:grid-cols-2 md:items-start">
        {familyList.length > 1 && (
          <section className="card flex flex-col gap-1 p-3">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <h2 className="text-sm">{t("variations")}</h2>
              <Link href="/guide#variations" className="text-xs text-brand underline">{t("whichVariantShort")}</Link>
            </div>
            <ul className="flex flex-col">
              {familyList.map((f) => (
                <li key={f.id}>
                  <Link
                    href={`/exercises/${f.id}`}
                    aria-current={f.id === exercise.id ? "page" : undefined}
                    className={`grid grid-cols-[2.25rem_1fr] items-baseline gap-2 rounded-md px-1.5 py-1 text-sm leading-snug ${f.id === exercise.id ? "bg-teal-50 font-semibold text-brand" : "hover:bg-slate-50"}`}
                  >
                    <span className="font-mono font-bold">{exerciseLabel(f)}</span>
                    <span>{f.variant ? f.variation_text || "—" : t("baseCard")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!drawing && !isEmptyBoard(board) && (
          <BoardView data={board!} className="card w-full p-2" label={t("drawingAlt", { label: exerciseLabel(exercise) })} />
        )}
        {(drawing || animSections.length > 0) && (
          <div className="flex flex-col gap-2">
            {drawing && (
              <ZoomImage
                src={drawing}
                alt={t("drawingAlt", { label: exerciseLabel(exercise) })}
                className="card w-full p-2"
                closeLabel={t("closeDrawing")}
                hint={t("enlargeDrawing")}
              />
            )}
            {animSections.length > 0 && (
              <PopupButton
                title={t("animationTitle", { label: exerciseLabel(exercise) })}
                closeLabel={t("closeDrawing")}
                className="btn-secondary self-start text-sm"
                label={<>▶ {t("animation")}</>}
              >
                <ExerciseAnimation
                  paths={ballPaths}
                  repeatFromStep={repeatFromStep}
                  sections={animSections}
                  stepText={stepText}
                  label={t("animationAlt", { label: exerciseLabel(exercise) })}
                />
              </PopupButton>
            )}
          </div>
        )}
      </div>

      {strokes.length > 0 && (
        <section className="card flex flex-col gap-2 p-3">
          <h2 className="text-sm">{tk("inCard")}</h2>
          <div className="flex flex-wrap gap-2">
            {strokes.map((s) => (
              <Link key={s} href={`/guide/technique/${s}`} className="chip">{tk(`stroke.${s}.name`)}</Link>
            ))}
          </div>
        </section>
      )}

      {exercise.variation_text && familyList.length <= 1 && (
        <section className="card p-3">
          <h2 className="text-sm">{t("variation")}</h2>
          <p className="text-sm">{exercise.variation_text}</p>
          <Link href="/guide#variations" className="text-sm text-brand underline">
            {t("whichVariant")}
          </Link>
        </section>
      )}

      {(ballPaths.length > 0 || exercise.ball_paths_text || exercise.repeat_from) && (
      <section className="card p-3">
        <h2 className="mb-1.5 px-1 text-sm">{exercise.card_type === "warmup" ? t("program") : t("ballPaths")}</h2>
        {showParsed && ballPaths.length > 0 ? (
          <ol className="grid grid-cols-[1.25rem_1.25rem_auto_1fr] items-baseline gap-x-2 gap-y-1 px-1 text-sm">
            {ballPaths.map((p, i) => (
              <li key={p.position} className="col-span-4 grid grid-cols-subgrid items-baseline">
                {p.section && p.section !== ballPaths[i - 1]?.section && (
                  <div className="col-span-4 mt-1.5 text-xs font-semibold text-slate-600 uppercase">{t("alternative", { section: p.section })}</div>
                )}
                {p.parsed ? (
                  <>
                    <span className="text-right font-mono text-xs text-slate-500">{p.step}.</span>
                    <span>
                      {p.player && (
                        <span className={`inline-block w-5 rounded text-center text-xs font-bold text-white ${p.player === "A" ? "bg-red-600" : "bg-blue-600"}`}>
                          {p.player}
                        </span>
                      )}
                    </span>
                    <span className="font-medium">{p.stroke}</span>
                    <span className="text-slate-600">{p.direction && <>→ {p.direction}</>}</span>
                  </>
                ) : (
                  <div className="col-span-4 text-slate-700">{p.raw}</div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="px-1 text-sm whitespace-pre-line">{exercise.ball_paths_text}</p>
        )}
        {exercise.repeat_from && (
          <p className="mt-1.5 px-1 text-xs text-slate-600">{t("repeatFrom", { from: exercise.repeat_from })}</p>
        )}
      </section>
      )}

      {(exercise.instruction || exercise.remarks) && (
        <section className="card flex flex-col gap-2 p-3 text-sm">
          {exercise.instruction && (
            <div>
              <h2 className="px-1 text-sm">{t("instruction")}</h2>
              <p className="px-1 whitespace-pre-line">{exercise.instruction}</p>
            </div>
          )}
          {exercise.remarks && (
            <div>
              <h2 className="px-1 text-sm">{t("remarks")}</h2>
              <p className="px-1 whitespace-pre-line">{exercise.remarks}</p>
            </div>
          )}
        </section>
      )}

      {canReview && (
        <details id="translation" className="card">
          <summary className="cursor-pointer font-semibold">
            {tr?.status === "reviewed" ? t("reviewEdit") : t("reviewTitle")}
          </summary>
          <p className="mt-2 text-sm text-slate-600">{t("reviewHelp")}</p>
          <form action={reviewTranslation} className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="exercise_id" value={id} />
            <input type="hidden" name="locale" value={locale} />
            {(["title", "instruction", "ball_paths_text", "repeat_from", "variation_text", "remarks"] as const)
              .filter((f) => dutch[f])
              .map((f) => (
                <label key={f} className="flex flex-col gap-1 text-sm">
                  <span className="font-medium">{t(`field.${f}`)}</span>
                  <span className="text-xs text-slate-500">NL: {dutch[f]}</span>
                  <textarea name={f} defaultValue={tr?.[f] ?? ""} rows={f === "title" || f === "repeat_from" ? 1 : 3} className="input" />
                </label>
              ))}
            <button className="btn-primary self-start">{t("reviewSave")}</button>
          </form>
        </details>
      )}

      <section className="card flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3">
        <h2 className="px-1 text-sm">{t("difficulty")}</h2>
        <form action={rateDifficulty} className="flex items-center">
          <input type="hidden" name="exercise_id" value={exercise.id} />
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              name="stars"
              value={n}
              className={`px-0.5 text-2xl leading-none ${mine && n <= mine.stars ? "text-amber-500" : "text-slate-300"}`}
              aria-label={t("stars", { n })}
            >
              ★
            </button>
          ))}
        </form>
        <p className="w-full px-1 text-xs text-slate-600">
          {stats ? t("average", { avg: stats.avg_stars, count: stats.ratings }) : t("noRatings")}
        </p>
      </section>

    </div>
  );
}
