import type { SupabaseClient } from "@supabase/supabase-js";
import { readVisibility } from "@/lib/visibility";

// After (or during) a training: attendance, stars per exercise and per player, quick
// physical/mental/behaviour scores, and the trainer's evaluation. The database rules
// decide who may (the trainer of the training, planners of the group).

const STATUSES = ["present", "absent", "excused", "injured", "late"] as const;
const ASPECTS = ["physical", "mental", "behaviour"] as const;
const DIFFICULTY = ["too_easy", "ok", "too_hard"] as const;

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const stars = (v: string) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

async function attendance(supabase: SupabaseClient, _userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const rows = formData
    .getAll("player_id")
    .map(String)
    .map((playerId) => ({ playerId, status: str(formData, `status_${playerId}`), remark: str(formData, `remark_${playerId}`) }))
    .filter((r) => (STATUSES as readonly string[]).includes(r.status))
    .map((r) => ({ training_id: id, player_id: r.playerId, status: r.status, remark: r.remark || null, updated_at: new Date().toISOString() }));
  const { error } = rows.length
    ? await supabase.from("attendance").upsert(rows, { onConflict: "training_id,player_id" })
    : { error: null };
  return { id, error, anchor: "#attendance" };
}

async function exerciseRatings(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const exerciseId = str(formData, "training_exercise_id");
  const own = stars(str(formData, "stars"));
  const difficulty = str(formData, "difficulty");
  let error = null;
  if (own || (DIFFICULTY as readonly string[]).includes(difficulty) || str(formData, "remark")) {
    ({ error } = await supabase.from("exercise_rating").upsert(
      {
        training_exercise_id: exerciseId,
        trainer_id: userId,
        stars: own,
        difficulty: (DIFFICULTY as readonly string[]).includes(difficulty) ? difficulty : null,
        remark: str(formData, "remark") || null,
      },
      { onConflict: "training_exercise_id,trainer_id" },
    ));
  }
  const players = formData
    .getAll("player_id")
    .map(String)
    .map((p) => ({ p, s: stars(str(formData, `stars_${p}`)), note: str(formData, `note_${p}`) }))
    .filter((r) => r.s);
  if (!error && players.length) {
    ({ error } = await supabase.from("player_exercise_rating").upsert(
      players.map((r) => ({
        training_exercise_id: exerciseId,
        player_id: r.p,
        stars: r.s!,
        note: r.note || null,
        rated_by: userId,
        rated_at: new Date().toISOString(),
        ...readVisibility(formData),
      })),
      { onConflict: "training_exercise_id,player_id" },
    ));
  }
  return { id, error, anchor: `#ex-${exerciseId}` };
}

async function aspectRatings(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const date = str(formData, "date");
  const rows = formData.getAll("player_id").map(String).flatMap((p) =>
    ASPECTS.map((a) => ({ p, a, s: stars(str(formData, `${a}_${p}`)) })).filter((r) => r.s),
  );
  // Quick scores are replaced as a whole for this training and trainer.
  let { error } = await supabase.from("player_aspect_rating").delete().eq("training_id", id).eq("rated_by", userId);
  if (!error && rows.length) {
    ({ error } = await supabase.from("player_aspect_rating").insert(
      rows.map((r) => ({ player_id: r.p, rated_by: userId, training_id: id, rated_on: date || undefined, aspect: r.a, stars: r.s!, ...readVisibility(formData) })),
    ));
  }
  return { id, error, anchor: "#aspects" };
}

async function evaluation(supabase: SupabaseClient, _userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const { error } = await supabase
    .from("training")
    .update({
      eval_good: str(formData, "eval_good") || null,
      eval_next: str(formData, "eval_next") || null,
      ...(formData.get("given") === "on" ? { status: "given" } : {}),
    })
    .eq("id", id);
  return { id, error, anchor: "#evaluation" };
}

// Shared by the server actions and the offline sync (forms saved on the phone without
// a connection are sent later through /api/offline-sync).
export const EVALUATE_KINDS = { attendance, exerciseRatings, aspectRatings, evaluation } as const;
export type EvaluateKind = keyof typeof EVALUATE_KINDS;

export async function applyEvaluate(kind: EvaluateKind, supabase: SupabaseClient, userId: string, formData: FormData) {
  return EVALUATE_KINDS[kind](supabase, userId, formData);
}
