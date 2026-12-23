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


// ---------------------------------------------------------------------------
// Quick rating (Nico, 2026-12-04): every tap is saved on its own.
// Per exercise one score for the whole group; it counts for every player who was there
// (from_group rows). Only players who stand out get their own score. Each rating can carry
// an external note (player and parents) and an internal note (trainers and TD only).
// ---------------------------------------------------------------------------

const has = (f: FormData, k: string) => f.get(k) !== null;
const PRESENT = ["present", "late"];

// Attendance that was never saved counts as "present", unless the player reported an
// absence: save that default once, so ratings never wait for the attendance.
async function ensureAttendance(supabase: SupabaseClient, trainingId: string) {
  const { data: existing, error } = await supabase.from("attendance").select("player_id, status").eq("training_id", trainingId);
  if (error) return { rows: [] as { player_id: string; status: string }[], error };
  const { data: training } = await supabase.from("training").select("group_id, date").eq("id", trainingId).single();
  if (!training) return { rows: existing ?? [], error: null };
  const { data: members } = await supabase.from("group_member").select("player_id").eq("group_id", training.group_id);
  const known = new Set((existing ?? []).map((r) => r.player_id as string));
  // A player can have two periods in the group: count them once.
  const missing = [...new Set((members ?? []).map((m) => m.player_id as string))].filter((p) => !known.has(p));
  if (!missing.length) return { rows: existing ?? [], error: null };
  const { data: absences } = await supabase
    .from("absence")
    .select("player_id, reason")
    .in("player_id", missing)
    .lte("from_date", training.date)
    .gte("to_date", training.date);
  const abs = new Map((absences ?? []).map((a) => [a.player_id as string, a.reason as string]));
  const rows = missing.map((p) => ({
    training_id: trainingId,
    player_id: p,
    status: abs.has(p) ? (abs.get(p) === "injury" ? "injured" : "excused") : "present",
  }));
  const { error: insError } = await supabase.from("attendance").upsert(rows, { onConflict: "training_id,player_id", ignoreDuplicates: true });
  return { rows: [...(existing ?? []), ...rows], error: insError };
}

// Bring the group scores in line: every present player without an own score gets the
// group score of each exercise; absent players and cleared group scores lose them.
async function syncGroupScores(supabase: SupabaseClient, userId: string, trainingId: string, only?: { exercise?: string; player?: string }) {
  const { rows, error } = await ensureAttendance(supabase, trainingId);
  if (error) return error;
  const present = new Set(rows.filter((r) => PRESENT.includes(r.status)).map((r) => r.player_id));
  const players = rows.map((r) => r.player_id).filter((p) => !only?.player || p === only.player);
  let exIds: string[];
  if (only?.exercise) exIds = [only.exercise];
  else {
    const { data: blocks } = await supabase.from("training_block").select("training_exercise(id)").eq("training_id", trainingId);
    exIds = ((blocks ?? []) as unknown as { training_exercise: { id: string }[] }[]).flatMap((b) => b.training_exercise.map((e) => e.id));
  }
  if (!exIds.length || !players.length) return null;
  const [{ data: group }, { data: current }] = await Promise.all([
    supabase.from("exercise_rating").select("training_exercise_id, stars").eq("trainer_id", userId).in("training_exercise_id", exIds),
    supabase.from("player_exercise_rating").select("training_exercise_id, player_id, from_group").in("training_exercise_id", exIds).in("player_id", players),
  ]);
  const groupStars = new Map((group ?? []).map((g) => [g.training_exercise_id as string, g.stars as number | null]));
  const cur = new Map((current ?? []).map((r) => [`${r.training_exercise_id}:${r.player_id}`, r.from_group as boolean]));
  const upserts: Record<string, unknown>[] = [];
  const removals: { ex: string; player: string }[] = [];
  for (const ex of exIds) {
    const g = groupStars.get(ex) ?? null;
    for (const p of players) {
      const fromGroup = cur.get(`${ex}:${p}`);
      if (fromGroup === false) continue; // own score: never overwritten
      if (g && present.has(p)) {
        upserts.push({ training_exercise_id: ex, player_id: p, stars: g, from_group: true, rated_by: userId, rated_at: new Date().toISOString(), show_player: true, show_parents: true });
      } else if (fromGroup === true) {
        removals.push({ ex, player: p });
      }
    }
  }
  if (upserts.length) {
    const { error: e } = await supabase.from("player_exercise_rating").upsert(upserts, { onConflict: "training_exercise_id,player_id" });
    if (e) return e;
  }
  for (const r of removals) {
    const { error: e } = await supabase
      .from("player_exercise_rating")
      .delete()
      .eq("training_exercise_id", r.ex)
      .eq("player_id", r.player)
      .eq("from_group", true);
    if (e) return e;
  }
  return null;
}

// One player's attendance (tap in the list).
async function attendanceOne(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const player = str(formData, "player_id");
  const status = str(formData, "status");
  let error = null;
  if ((STATUSES as readonly string[]).includes(status)) {
    ({ error } = await supabase.from("attendance").upsert(
      { training_id: id, player_id: player, status, remark: has(formData, "remark") ? str(formData, "remark") || null : undefined, updated_at: new Date().toISOString() },
      { onConflict: "training_id,player_id" },
    ));
  }
  if (!error) error = await syncGroupScores(supabase, userId, id, { player });
  return { id, error, anchor: "#attendance" };
}

// The group score of one exercise, how hard it was and a remark. Only the fields sent change.
async function groupScore(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const ex = str(formData, "training_exercise_id");
  const { data: old } = await supabase
    .from("exercise_rating")
    .select("stars, difficulty, remark")
    .eq("training_exercise_id", ex)
    .eq("trainer_id", userId)
    .maybeSingle();
  const difficulty = str(formData, "difficulty");
  const row = {
    training_exercise_id: ex,
    trainer_id: userId,
    stars: has(formData, "stars") ? stars(str(formData, "stars")) : (old?.stars ?? null),
    difficulty: has(formData, "difficulty") ? ((DIFFICULTY as readonly string[]).includes(difficulty) ? difficulty : null) : (old?.difficulty ?? null),
    remark: has(formData, "remark") ? str(formData, "remark") || null : (old?.remark ?? null),
  };
  let { error } = await supabase.from("exercise_rating").upsert(row, { onConflict: "training_exercise_id,trainer_id" });
  if (!error && has(formData, "stars")) error = await syncGroupScores(supabase, userId, id, { exercise: ex });
  return { id, error, anchor: `#ex-${ex}` };
}

export async function saveStaffNote(
  supabase: SupabaseClient,
  userId: string,
  target: { training_exercise_id?: string; training_id?: string; match_id?: string; event_id?: string },
  player: string,
  text: string,
) {
  const [[col, value]] = Object.entries(target) as [string, string][];
  const { error } = await supabase.from("staff_note").delete().eq(col, value).eq("player_id", player).eq("created_by", userId);
  if (error || !text) return error;
  const { error: e } = await supabase.from("staff_note").insert({ ...target, player_id: player, text: text.slice(0, 4000), created_by: userId });
  return e;
}

// One player on one exercise: an own score (or back to the group score with an empty
// value), and the external and internal notes.
async function playerScore(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const ex = str(formData, "training_exercise_id");
  const player = str(formData, "player_id");
  let error = null;
  if (has(formData, "stars")) {
    const s = stars(str(formData, "stars"));
    if (s) {
      ({ error } = await supabase.from("player_exercise_rating").upsert(
        { training_exercise_id: ex, player_id: player, stars: s, from_group: false, rated_by: userId, rated_at: new Date().toISOString(), show_player: true, show_parents: true },
        { onConflict: "training_exercise_id,player_id" },
      ));
    } else {
      // Back to the group score: keep the external note, if any.
      ({ error } = await supabase
        .from("player_exercise_rating")
        .update({ from_group: true, rated_by: userId })
        .eq("training_exercise_id", ex)
        .eq("player_id", player));
      if (!error) error = await syncGroupScores(supabase, userId, id, { exercise: ex, player });
    }
  }
  if (!error && has(formData, "note")) {
    const note = str(formData, "note") || null;
    const { data: row } = await supabase.from("player_exercise_rating").select("player_id").eq("training_exercise_id", ex).eq("player_id", player).maybeSingle();
    if (row) {
      ({ error } = await supabase.from("player_exercise_rating").update({ note, rated_by: userId }).eq("training_exercise_id", ex).eq("player_id", player));
    } else if (note) {
      error = { code: "no_score", message: "no_score", details: "", hint: "", name: "PostgrestError" } as never;
    }
  }
  if (!error && has(formData, "note_internal")) {
    error = await saveStaffNote(supabase, userId, { training_exercise_id: ex }, player, str(formData, "note_internal"));
  }
  return { id, error, anchor: `#ex-${ex}` };
}

// One physical / mental / behaviour score of one player ("" removes it).
async function aspectOne(supabase: SupabaseClient, userId: string, formData: FormData) {
  const id = str(formData, "training_id");
  const player = str(formData, "player_id");
  const aspect = str(formData, "aspect");
  if (!(ASPECTS as readonly string[]).includes(aspect)) return { id, error: null, anchor: "#aspects" };
  let { error } = await supabase
    .from("player_aspect_rating")
    .delete()
    .eq("training_id", id)
    .eq("player_id", player)
    .eq("aspect", aspect)
    .eq("rated_by", userId);
  const s = stars(str(formData, "stars"));
  if (!error && s) {
    ({ error } = await supabase.from("player_aspect_rating").insert({
      player_id: player,
      rated_by: userId,
      training_id: id,
      rated_on: str(formData, "date") || undefined,
      aspect,
      stars: s,
      show_player: true,
      show_parents: true,
    }));
  }
  return { id, error, anchor: "#aspects" };
}

// Shared by the server actions and the offline sync (forms saved on the phone without
// a connection are sent later through /api/offline-sync).
export const EVALUATE_KINDS = {
  attendance,
  exerciseRatings,
  aspectRatings,
  evaluation,
  attendanceOne,
  groupScore,
  playerScore,
  aspectOne,
} as const;
export type EvaluateKind = keyof typeof EVALUATE_KINDS;

export async function applyEvaluate(kind: EvaluateKind, supabase: SupabaseClient, userId: string, formData: FormData) {
  return EVALUATE_KINDS[kind](supabase, userId, formData);
}
