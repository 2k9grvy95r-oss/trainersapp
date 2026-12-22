import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { LiveTimer } from "@/components/live-timer";
import { groupPlayers, loadTraining } from "@/lib/trainings";
import { drawingUrl } from "@/lib/env";
import { animatableSections, type AnimPath } from "@/lib/exercise-animation";
import type { RatingData } from "@/components/block-rating";

// Giving the training on the phone: a timer per block with the exercises of that block.
export default async function LiveTrainingPage({ params }: PageProps<"/trainings/[id]/live">) {
  const { id } = await params;
  const t = await getTranslations("trainings");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;

  // Drawings as on the printout: variants use their base card's, only the table (crop/).
  const baseIds = blocks
    .flatMap((b) => b.exercises)
    .map((e) => e.exercise)
    .filter((e) => e && !e.drawing_path && e.base_exercise_id)
    .map((e) => e!.base_exercise_id!);
  const { data: bases } = baseIds.length ? await supabase.from("exercise").select("id, drawing_path").in("id", baseIds) : { data: [] };
  const baseDrawing = new Map((bases ?? []).map((b) => [b.id as string, b.drawing_path as string | null]));
  const drawingOf = (ex: NonNullable<(typeof blocks)[number]["exercises"][number]["exercise"]>) => {
    const path = ex.drawing_path ?? (ex.base_exercise_id ? baseDrawing.get(ex.base_exercise_id) : null);
    return drawingUrl(path && ex.card_type !== "warmup" ? `crop/${path}` : path);
  };

  // The ball paths of the cards, for the same animation as on the exercise page.
  const cards = blocks.flatMap((b) => b.exercises.flatMap((e) => (e.exercise && e.exercise.card_type !== "warmup" ? [e.exercise] : [])));
  const { data: paths } = cards.length
    ? await supabase
        .from("ball_path")
        .select("exercise_id, section, step, player, stroke, direction, parsed")
        .in("exercise_id", [...new Set(cards.map((c) => c.id))])
        .order("position")
    : { data: [] };
  const pathsOf = Map.groupBy((paths ?? []) as (AnimPath & { exercise_id: string })[], (p) => p.exercise_id);
  const tx = await getTranslations("exercise");
  const animationOf = (ex: (typeof cards)[number], label: string) => {
    const own = pathsOf.get(ex.id) ?? [];
    const repeatFromStep = (ex as { repeat_from_step?: number | null }).repeat_from_step ?? null;
    const sections = animatableSections(own, repeatFromStep);
    if (!sections.length) return null;
    // When translated, the Dutch strokes are left out (as on the exercise page).
    const dutch = locale === "nl" || ex.untranslated;
    return {
      paths: own,
      repeatFromStep,
      sections,
      stepText: Object.fromEntries(
        own.map((p) => [
          `${p.section ?? ""}|${p.step}`,
          dutch ? `${p.step}. ${p.player}: ${p.stroke} → ${p.direction}` : tx("animationStep", { step: p.step ?? 0, player: p.player ?? "" }),
        ]),
      ),
      title: tx("animationTitle", { label }),
      alt: tx("animationAlt", { label }),
    };
  };

  const timerBlocks = blocks.map((b) => ({
    id: b.id,
    name: b.name,
    minutes: Math.max(1, b.end_min - b.start_min),
    lines: [
      ...(b.notes ? b.notes.split(/\n+/) : []),
      ...b.exercises.map((e) =>
        e.exercise ? `${t("exercise")} ${e.label}${e.execution ? ` (${e.execution})` : ""}: ${e.exercise.lines.slice(0, 2).join(" / ")}` : e.free_text ?? "",
      ),
    ],
    drawings: b.exercises
      .map((e) => ({
        id: e.id,
        label: e.label,
        url: e.exercise ? drawingOf(e.exercise) : null,
        animation: e.exercise && e.exercise.card_type !== "warmup" ? animationOf(e.exercise, e.label) : null,
      }))
      .filter((d) => d.url || d.animation),
  }));
  // Only the trainer who enters the scores gets the rating sheet after each block.
  const { data: canEdit } = await supabase.rpc("can_rate_training", { p_training: id });
  let rating: RatingData | undefined;
  if (canEdit) {
    const players = await groupPlayers(supabase, training.group_id);
    const ids = players.map((p) => p.id);
    const exIds = blocks.flatMap((b) => b.exercises.filter((e) => e.exercise || e.free_text).map((e) => e.id));
    const none = ["00000000-0000-0000-0000-000000000000"];
    const [{ data: attendance }, { data: absences }, { data: group }, { data: own }] = await Promise.all([
      supabase.from("attendance").select("player_id, status").eq("training_id", id),
      supabase.from("absence").select("player_id").in("player_id", ids.length ? ids : none).lte("from_date", training.date).gte("to_date", training.date),
      supabase.from("exercise_rating").select("training_exercise_id, stars").eq("trainer_id", user!.id).in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("player_exercise_rating").select("training_exercise_id, player_id, stars").eq("from_group", false).in("training_exercise_id", exIds.length ? exIds : none),
    ]);
    const att = new Map((attendance ?? []).map((a) => [a.player_id as string, a.status as string]));
    const away = new Set((absences ?? []).map((a) => a.player_id as string));
    const groupStars = new Map((group ?? []).map((g) => [g.training_exercise_id as string, g.stars as number | null]));
    rating = {
      trainingId: id,
      // Not filled in yet = there, unless the player reported an absence.
      players: players
        .filter((p) => (att.has(p.id) ? ["present", "late"].includes(att.get(p.id)!) : !away.has(p.id)))
        .map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name.slice(0, 1)}.` })),
      blocks: Object.fromEntries(
        blocks.map((b) => [
          b.id,
          b.exercises
            .filter((e) => e.exercise || e.free_text)
            .map((e) => ({
              id: e.id,
              label: e.label,
              title: e.exercise?.title ?? "",
              stars: groupStars.get(e.id) ?? null,
              own: Object.fromEntries((own ?? []).filter((r) => r.training_exercise_id === e.id).map((r) => [r.player_id as string, r.stars as number])),
            })),
        ]),
      ),
    };
  }
  const te = await getTranslations("evaluate");
  // next-intl placeholders are filled in on the client.
  const raw = (key: string) => t.raw(key) as string;

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/trainings/${id}`} className="text-sm text-brand hover:underline">
        ← {training.training_group?.name}
      </Link>
      {training.lesson_goal && <p className="font-medium">{training.lesson_goal}</p>}
      <LiveTimer
        blocks={timerBlocks}
        labels={{
          start: t("start"),
          pause: t("pause"),
          next: t("next"),
          prev: t("prev"),
          reset: t("reset"),
          finished: t("finished"),
          blockOf: raw("blockOf"),
          nextBlock: raw("nextBlock"),
          animation: tx("animation"),
          close: tx("closeDrawing"),
        }}
        rating={rating}
        ratingLabels={{
          title: te("blockTitle"),
          groupScore: te("groupScore"),
          help: te("blockHelp"),
          better: te("better"),
          struggled: te("struggled"),
          done: te("blockDone"),
          saved: te("savedAuto"),
          offline: te("savedOffline"),
          error: te("saveFailed"),
          firstGroup: te("firstGroup"),
          rateBlock: te("rateBlock"),
        }}
      />
    </div>
  );
}
