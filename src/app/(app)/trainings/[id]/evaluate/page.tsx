import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { SelfOfTraining } from "@/components/self-rating";
import { OfflineForms } from "@/components/offline-forms";
import { Flash } from "@/components/flash";
import { EvaluateBoard, type EvalData, type EvalPlayerScore } from "@/components/evaluate-board";
import { groupPlayers, loadTraining, trainerName } from "@/lib/trainings";

// "Na de training": attendance, one score per exercise for the group with exceptions per
// player (external and internal note), quick physical/mental/behaviour scores and the
// trainer's evaluation. Every tap is saved on its own (see components/evaluate-board.tsx).
export default async function EvaluatePage({ params, searchParams }: PageProps<"/trainings/[id]/evaluate">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("evaluate");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;
  const { data: canEdit } = await supabase.rpc("can_edit_training", { p_training: id });
  if (!canEdit) notFound();
  // With two trainers only one of them enters the scores; the other does attendance and evaluation.
  const { data: canRate } = await supabase.rpc("can_rate_training", { p_training: id });
  const scorer = training.co_trainer_rates && training.co_trainer_id ? training.co_trainer : training.trainer;

  const players = await groupPlayers(supabase, training.group_id);
  const ids = players.map((p) => p.id);
  const cards = blocks.flatMap((b) => b.exercises.filter((e) => e.exercise || e.free_text).map((e) => ({ ...e, block: b.name })));
  const exIds = cards.map((c) => c.id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const [{ data: attendance }, { data: absences }, { data: exRatings }, { data: pRatings }, { data: notes }, { data: aspects }, { data: evalRow }] =
    await Promise.all([
      supabase.from("attendance").select("player_id, status").eq("training_id", id),
      supabase.from("absence").select("player_id, reason").in("player_id", ids.length ? ids : none).lte("from_date", training.date).gte("to_date", training.date),
      supabase.from("exercise_rating").select("training_exercise_id, stars, difficulty, remark").eq("trainer_id", user!.id).in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("player_exercise_rating").select("training_exercise_id, player_id, stars, note, from_group").in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("staff_note").select("training_exercise_id, player_id, text").eq("created_by", user!.id).in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("player_aspect_rating").select("player_id, aspect, stars").eq("training_id", id).eq("rated_by", user!.id),
      supabase.from("training").select("eval_good, eval_next, status").eq("id", id).single(),
    ]);
  // "Ik kom niet" counts as told beforehand.
  const { data: rsvps } = await supabase.from("training_rsvp").select("player_id").eq("training_id", id).eq("coming", false);
  const { data: goalRows } = await supabase
    .from("player_goal")
    .select("player_id, title, progress, target_date")
    .eq("status", "open")
    .in("player_id", ids.length ? ids : none)
    .order("target_date", { nullsFirst: false });
  const tg = await getTranslations("goals");
  const goals = (goalRows ?? []) as { player_id: string; title: string; progress: number | null; target_date: string | null }[];
  const att = new Map((attendance ?? []).map((a) => [a.player_id as string, a.status as string]));
  const abs = new Map((absences ?? []).map((a) => [a.player_id as string, a.reason as string]));
  for (const r of rsvps ?? []) if (!abs.has(r.player_id)) abs.set(r.player_id as string, "rsvp");
  const exR = new Map((exRatings ?? []).map((r) => [r.training_exercise_id as string, r]));
  const internal = new Map((notes ?? []).map((n) => [`${n.training_exercise_id}:${n.player_id}`, n.text as string]));

  const data: EvalData = {
    trainingId: id,
    date: training.date,
    players: players.map((p) => {
      const reason = abs.get(p.id) ?? null;
      return {
        id: p.id,
        name: `${p.first_name} ${p.last_name}`,
        status: att.get(p.id) ?? (reason ? (reason === "injury" ? "injured" : "excused") : "present"),
        reported: reason,
      };
    }),
    exercises: cards.map((c) => {
      const own = exR.get(c.id);
      const scores: Record<string, EvalPlayerScore> = {};
      for (const r of pRatings ?? []) {
        if (r.training_exercise_id !== c.id) continue;
        scores[r.player_id as string] = {
          stars: r.stars as number,
          fromGroup: !!r.from_group,
          note: (r.note as string | null) ?? "",
          internal: internal.get(`${c.id}:${r.player_id}`) ?? "",
        };
      }
      // An internal note without a score (e.g. the player was rated later by the group).
      for (const [key, text] of internal) {
        const [ex, player] = key.split(":");
        if (ex === c.id && !scores[player]) scores[player] = { stars: own?.stars ?? 0, fromGroup: true, note: "", internal: text };
      }
      return {
        id: c.id,
        label: c.label,
        cardType: c.exercise?.card_type ?? "",
        title: c.exercise?.title ?? "",
        block: c.block,
        stars: (own?.stars as number | null) ?? null,
        difficulty: (own?.difficulty as string | null) ?? null,
        remark: (own?.remark as string | null) ?? "",
        players: scores,
      };
    }),
    aspects: (aspects ?? []).reduce<Record<string, Record<string, number>>>((acc, r) => {
      (acc[r.player_id as string] ??= {})[r.aspect as string] = r.stars as number;
      return acc;
    }, {}),
    evalGood: evalRow?.eval_good ?? "",
    evalNext: evalRow?.eval_next ?? "",
    given: evalRow?.status === "given",
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/trainings/${id}`} className="text-sm text-brand hover:underline">
          ← {training.training_group?.name} · {format.dateTime(new Date(training.date), { dateStyle: "medium" })}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
      </div>
      <Flash msg={msg} />
      <OfflineForms />
      {!canRate && (
        <p className="card border-amber-200 bg-amber-50 text-sm font-medium text-amber-900">
          {t("notScorer", { name: trainerName(scorer) || t("scorerUnknown") })}
        </p>
      )}
      {goals.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer font-semibold">🎯 {tg("inTraining", { n: goals.length })}</summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {players
              .filter((p) => goals.some((g) => g.player_id === p.id))
              .map((p) => (
                <li key={p.id}>
                  <span className="font-medium">
                    {p.first_name} {p.last_name}:
                  </span>{" "}
                  {goals
                    .filter((g) => g.player_id === p.id)
                    .map((g) => g.title + (g.progress ? ` (${"★".repeat(g.progress)})` : ""))
                    .join(" · ")}
                </li>
              ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">{tg("inTrainingHelp")}</p>
        </details>
      )}
      <SelfOfTraining supabase={supabase} trainingId={id} players={players} />
      <EvaluateBoard data={data} canRate={!!canRate} />
    </div>
  );
}
