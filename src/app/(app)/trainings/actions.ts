"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { AGE_CATEGORIES, BLOCK_GOALS, EQUIPMENT, scaleBlocks, TRAINING_STATUS } from "@/lib/trainings";
import { EXECUTION_FORMS, PERIODS } from "@/lib/guide";
import { cleanDates } from "@/lib/recurrence";

// Building trainings. Everything runs as the logged-in user; the database rules decide
// who may plan for which group (trainer of the group, head trainer, club manager, ...).

function str(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}
function int(formData: FormData, name: string, min: number, max: number): number | null {
  const v = Number(str(formData, name));
  return Number.isInteger(v) && v >= min && v <= max ? v : null;
}
function oneOf<T extends readonly string[]>(value: string, options: T): T[number] | null {
  return (options as readonly string[]).includes(value) ? (value as T[number]) : null;
}

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}

function back(id: string, msg: string, extra = ""): never {
  revalidatePath(`/trainings/${id}`);
  redirect(`/trainings/${id}?msg=${msg}${extra}`);
}

function trainingParams(formData: FormData) {
  return {
    lesson_goal: str(formData, "lesson_goal") || null,
    sub_goal: str(formData, "sub_goal") || null,
    period: oneOf(str(formData, "period"), PERIODS),
    level: int(formData, "level", 1, 5),
    age_category: oneOf(str(formData, "age_category"), AGE_CATEGORIES),
    table_count: int(formData, "table_count", 1, 30),
    player_count: int(formData, "player_count", 1, 100),
    theme_id: str(formData, "theme_id") || null,
    equipment: formData.getAll("equipment").map(String).filter((e) => (EQUIPMENT as readonly string[]).includes(e)),
  };
}

// Trainer 1 and 2 of a training, checked against the trainers of the group. Trainer 1
// enters the scores unless "scorer" is 2. Returns null when the form has no trainer fields.
async function trainerFields(
  supabase: Awaited<ReturnType<typeof createClient>>,
  formData: FormData,
  groupId: string,
  fallback: string,
  keepIds: (string | null)[] = [],
) {
  if (!formData.has("trainer_id")) return null;
  const { data } = await supabase.rpc("group_trainer_options", { p_group: groupId });
  const options = ((data ?? []) as { user_id: string }[]).map((o) => o.user_id);
  const allowed = new Set([fallback, ...keepIds.filter((x): x is string => !!x), ...options]);
  const keep = (id: string) => (id && allowed.has(id) ? id : null);
  const first = keep(str(formData, "trainer_id")) ?? fallback;
  const second = keep(str(formData, "co_trainer_id"));
  const co = second && second !== first ? second : null;
  return { trainer_id: first, co_trainer_id: co, co_trainer_rates: !!co && str(formData, "scorer") === "2" };
}

// The trainers that can be picked for a group (used by the form when the group changes).
export async function trainerOptions(groupId: string) {
  const { supabase } = await client();
  const { data } = await supabase.rpc("group_trainer_options", { p_group: groupId });
  return ((data ?? []) as { user_id: string; full_name: string }[]).map((o) => ({ id: o.user_id, name: o.full_name }));
}

export async function createTraining(formData: FormData) {
  const { supabase, userId } = await client();
  const groupId = str(formData, "group_id");
  const templateId = str(formData, "template_id");
  // A series: the dates ticked in the preview (the first one becomes this training).
  const series = Number(str(formData, "repeat")) > 0 ? cleanDates(formData.getAll("dates")) : [];
  if (Number(str(formData, "repeat")) > 0 && !series.length) redirect("/trainings/new?msg=noDates");
  const date = series[0] ?? str(formData, "date");
  if (!groupId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) redirect("/trainings/new?msg=missing");

  const { data: template } = templateId
    ? await supabase
        .from("template")
        .select("id, duration_min, period, template_block(position, name_nl, description_nl, start_min, end_min, suggested_card_type, goal)")
        .eq("id", templateId)
        .maybeSingle()
    : { data: null };
  const duration = int(formData, "duration_min", 15, 300) ?? template?.duration_min ?? 60;

  const { data: training, error } = await supabase
    .from("training")
    .insert({
      group_id: groupId,
      trainer_id: userId,
      ...(await trainerFields(supabase, formData, groupId, userId)),
      created_by: userId,
      date,
      start_time: str(formData, "start_time") || null,
      template_id: template?.id ?? null,
      duration_min: duration,
      ...trainingParams(formData),
      period: oneOf(str(formData, "period"), PERIODS) ?? template?.period ?? null,
    })
    .select("id")
    .single();
  if (error || !training) redirect(`/trainings/new?msg=${error?.code === "42501" ? "notAllowed" : "error"}`);

  type TB = { position: number; name_nl: string; description_nl: string | null; start_min: number; end_min: number; suggested_card_type: string | null; goal: string | null };
  const tBlocks = ((template?.template_block ?? []) as TB[]).sort((a, b) => a.position - b.position);
  const blocks = tBlocks.length
    ? scaleBlocks(tBlocks, duration)
    : scaleBlocks(
        [
          { position: 1, name_nl: "Opwarming", description_nl: null, start_min: 0, end_min: 10, suggested_card_type: null, goal: "warmup" },
          { position: 2, name_nl: "Oefening", description_nl: null, start_min: 10, end_min: 50, suggested_card_type: null, goal: "technique" },
          { position: 3, name_nl: "Cooldown", description_nl: null, start_min: 50, end_min: 60, suggested_card_type: null, goal: "cooldown" },
        ],
        duration,
      );
  await supabase.from("training_block").insert(
    blocks.map((b, i) => ({
      training_id: training.id,
      position: i + 1,
      name: b.name_nl,
      notes: b.description_nl,
      start_min: b.start_min,
      end_min: b.end_min,
      suggested_card_type: b.suggested_card_type,
      goal: b.goal,
    })),
  );
  if (series.length > 1) {
    const rest = series.slice(1);
    const { data: copies, error: copyError } = await supabase.rpc("copy_training", { p_training: training.id, p_dates: rest });
    if (copyError || !copies?.length) redirect(`/trainings/${training.id}?tab=blocks&msg=error`);
    await keepTrainer2(supabase, training.id, copies as string[]);
    await supabase.rpc("link_series", { p_training: training.id, p_copies: copies as string[] });
    revalidatePath("/trainings");
    redirect(`/trainings/${training.id}?tab=blocks&msg=seriesCreated`);
  }
  revalidatePath("/trainings");
  redirect(`/trainings/${training.id}?tab=blocks`);
}

export async function updateTraining(formData: FormData) {
  const { supabase, userId } = await client();
  const id = str(formData, "training_id");
  const date = str(formData, "date");
  const { data: current } = await supabase.from("training").select("group_id, trainer_id, co_trainer_id, series_id, date").eq("id", id).maybeSingle();
  const trainers = current
    ? await trainerFields(supabase, formData, current.group_id, current.trainer_id ?? userId, [current.co_trainer_id])
    : null;
  const { error } = await supabase
    .from("training")
    .update({
      ...(date ? { date } : {}),
      start_time: str(formData, "start_time") || null,
      status: oneOf(str(formData, "status"), TRAINING_STATUS) ?? "draft",
      ...trainingParams(formData),
      ...trainers,
    })
    .eq("id", id);
  // "Ook voor de volgende trainingen van deze reeks": the same status for the later trainings
  // of the series that are not given or cancelled yet (a whole series from Klad to Gepland).
  const status = oneOf(str(formData, "status"), TRAINING_STATUS) ?? "draft";
  if (!error && formData.get("status_series") === "on" && current?.series_id && ["draft", "planned"].includes(status)) {
    // Planning goes through the database: one notification for the whole series.
    const { error: seriesError } =
      status === "planned"
        ? await supabase.rpc("plan_training", { p_training: id, p_series: true })
        : await supabase
            .from("training")
            .update({ status })
            .eq("series_id", current.series_id)
            .gt("date", date || current.date)
            .eq("status", "planned");
    if (seriesError) back(id, "error");
  }
  back(id, error ? "error" : "saved");
}

// "Zet op de agenda": a draft becomes planned, so players and parents see it. With "series" the
// later drafts of the same series too; the group gets one notification.
export async function planTraining(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const { error } = await supabase.rpc("plan_training", { p_training: id, p_series: formData.get("series") === "1" });
  revalidatePath("/trainings");
  back(id, error ? "error" : "trainingPlanned");
}

export async function deleteTraining(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const { error } = await supabase.from("training").delete().eq("id", id);
  if (error) back(id, "error");
  revalidatePath("/trainings");
  redirect("/trainings?msg=removed");
}

// --- Blocks -------------------------------------------------------------------

export async function updateBlock(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const blockId = str(formData, "block_id");
  const minutes = int(formData, "minutes", 1, 180);
  const name = str(formData, "name");
  if (!name || !minutes) back(id, "missing");
  const { data: block } = await supabase.from("training_block").select("start_min").eq("id", blockId).single();
  const { error } = await supabase
    .from("training_block")
    .update({
      name,
      goal: oneOf(str(formData, "goal"), BLOCK_GOALS),
      notes: str(formData, "notes") || null,
      end_min: (block?.start_min ?? 0) + minutes,
    })
    .eq("id", blockId);
  if (!error) await supabase.rpc("layout_training_blocks", { p_training: id, p_order: null });
  back(id, error ? "error" : "saved", `#block-${blockId}`);
}

export async function moveBlock(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const blockId = str(formData, "block_id");
  const dir = str(formData, "dir") === "up" ? -1 : 1;
  const { data: blocks } = await supabase.from("training_block").select("id").eq("training_id", id).order("position");
  const order = (blocks ?? []).map((b) => b.id);
  const i = order.indexOf(blockId);
  const j = i + dir;
  if (i >= 0 && j >= 0 && j < order.length) {
    [order[i], order[j]] = [order[j], order[i]];
    const { error } = await supabase.rpc("layout_training_blocks", { p_training: id, p_order: order });
    if (error) back(id, "error");
  }
  back(id, "saved", `#block-${blockId}`);
}

export async function addBlock(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const name = str(formData, "name");
  const minutes = int(formData, "minutes", 1, 180) ?? 10;
  if (!name) back(id, "missing");
  const { data: last } = await supabase
    .from("training_block")
    .select("position, end_min")
    .eq("training_id", id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const start = last?.end_min ?? 0;
  const { error } = await supabase.from("training_block").insert({
    training_id: id,
    position: (last?.position ?? 0) + 1,
    name,
    goal: oneOf(str(formData, "goal"), BLOCK_GOALS),
    start_min: start,
    end_min: start + minutes,
  });
  if (!error) await supabase.rpc("layout_training_blocks", { p_training: id, p_order: null });
  back(id, error ? "error" : "saved");
}

export async function deleteBlock(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const { error } = await supabase.from("training_block").delete().eq("id", str(formData, "block_id"));
  if (!error) await supabase.rpc("layout_training_blocks", { p_training: id, p_order: null });
  back(id, error ? "error" : "removed");
}

// --- Exercises in a block ----------------------------------------------------------

export async function addExercise(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const blockId = str(formData, "block_id");
  const exerciseId = str(formData, "exercise_id") || null;
  const freeText = str(formData, "free_text") || null;
  if (!exerciseId && !freeText) back(id, "missing");
  const { data: last } = await supabase
    .from("training_exercise")
    .select("position")
    .eq("block_id", blockId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await supabase.from("training_exercise").insert({
    block_id: blockId,
    exercise_id: exerciseId,
    free_text: freeText,
    position: (last?.position ?? 0) + 1,
  });
  back(id, error ? "error" : "exerciseAdded", `#block-${blockId}`);
}

export async function removeExercise(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const blockId = str(formData, "block_id");
  const { error } = await supabase.from("training_exercise").delete().eq("id", str(formData, "id"));
  back(id, error ? "error" : "removed", `#block-${blockId}`);
}

// --- Reuse ----------------------------------------------------------------------------

// The copies keep trainer 2 and who enters the scores.
async function keepTrainer2(supabase: Awaited<ReturnType<typeof createClient>>, id: string, copies: string[]) {
  const { data: src } = await supabase.from("training").select("co_trainer_id, co_trainer_rates").eq("id", id).single();
  if (src?.co_trainer_id) {
    await supabase
      .from("training")
      .update({ co_trainer_id: src.co_trainer_id, co_trainer_rates: src.co_trainer_rates })
      .in("id", copies);
  }
}

// Copy to one date, or (repeat > 0) to every date ticked in the series preview.
export async function copyTraining(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const repeat = Number(str(formData, "repeat")) > 0;
  const dates = repeat ? cleanDates(formData.getAll("dates")) : cleanDates([str(formData, "date")]);
  if (!dates.length) back(id, repeat ? "noDates" : "missing");
  const { data, error } = await supabase.rpc("copy_training", { p_training: id, p_dates: dates });
  if (error || !data?.length) back(id, "error");
  await keepTrainer2(supabase, id, data as string[]);
  revalidatePath("/trainings");
  redirect(`/trainings/${data[0]}?msg=${dates.length > 1 ? "seriesCreated" : "copied"}`);
}

export async function saveAsTemplate(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const name = str(formData, "name");
  if (!name) back(id, "missing");
  const { error } = await supabase.rpc("save_training_as_template", { p_training: id, p_name: name });
  back(id, error ? "error" : "templateSaved");
}

// From a suggestion on the player profile: add the card to a training, in the block meant
// for that card type (else the longest block), and open the training there.
export async function addSuggestedExercise(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const exerciseId = str(formData, "exercise_id");
  if (!id || !exerciseId) back(id, "missing");
  const [{ data: blocks }, { data: exercise }] = await Promise.all([
    supabase.from("training_block").select("id, start_min, end_min, suggested_card_type").eq("training_id", id).order("position"),
    supabase.from("exercise").select("card_type").eq("id", exerciseId).maybeSingle(),
  ]);
  const list = blocks ?? [];
  if (!list.length) back(id, "missing");
  const block =
    list.find((b) => b.suggested_card_type && b.suggested_card_type === exercise?.card_type) ??
    [...list].sort((a, b) => b.end_min - b.start_min - (a.end_min - a.start_min))[0];
  const { data: last } = await supabase
    .from("training_exercise")
    .select("position")
    .eq("block_id", block.id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await supabase
    .from("training_exercise")
    .insert({ block_id: block.id, exercise_id: exerciseId, position: (last?.position ?? 0) + 1 });
  back(id, error ? "error" : "exerciseAdded", `#block-${block.id}`);
}

// How an exercise is played: point after n contacts (○), free play after n (<), or pyramid (△).
export async function setExecution(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "training_id");
  const blockId = str(formData, "block_id");
  const form = oneOf(str(formData, "execution_form"), EXECUTION_FORMS);
  const { error } = await supabase
    .from("training_exercise")
    .update({ execution_form: form, execution_count: form ? int(formData, "execution_count", 1, 50) : null })
    .eq("id", str(formData, "id"));
  back(id, error ? "error" : "saved", `#block-${blockId}`);
}
