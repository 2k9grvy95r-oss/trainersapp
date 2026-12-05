"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ATTACK_DEFENSE, CARD_TYPES } from "@/lib/exercises";
import { isEmptyBoard, parseBoard } from "@/lib/board";

// A new exercise (or a change to one) made in the app, with a drawing from the tactic board.
// Trainers make private exercises; an admin can put one in the shared bank.

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string, min: number, max: number) => {
  const n = Number(str(f, k));
  return str(f, k) && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

function fields(formData: FormData) {
  const cardType = str(formData, "card_type");
  const ad = str(formData, "attack_defense");
  const board = parseBoard(str(formData, "board"));
  return {
    title: str(formData, "title").slice(0, 120),
    card_type: ((CARD_TYPES as readonly string[]).includes(cardType) ? cardType : "custom") as (typeof CARD_TYPES)[number],
    attack_defense: (ATTACK_DEFENSE as readonly string[]).includes(ad) ? ad : null,
    level: num(formData, "level", 1, 5),
    duration_min: num(formData, "duration_min", 1, 240),
    instruction: str(formData, "instruction").slice(0, 2000) || null,
    ball_paths_text: str(formData, "ball_paths_text").slice(0, 2000) || null,
    remarks: str(formData, "remarks").slice(0, 2000) || null,
    board: isEmptyBoard(board) ? null : board,
  };
}

export async function createExercise(formData: FormData) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const row = fields(formData);
  if (!row.title) redirect("/exercises/new?msg=missing");
  const shared = formData.get("shared") === "on";
  const { data: isAdmin } = shared ? await supabase.rpc("is_admin") : { data: false };
  const { data, error } = await supabase
    .from("exercise")
    .insert({
      ...row,
      owner_id: shared && isAdmin ? null : auth.user.id,
      number: shared && isAdmin ? num(formData, "number", 1, 99999) : null,
      source: shared && isAdmin ? "admin" : "custom",
    })
    .select("id")
    .single();
  if (error || !data) redirect(`/exercises/new?msg=${error?.code === "23505" ? "duplicate" : "error"}`);
  revalidatePath("/exercises");
  redirect(`/exercises/${data.id}?msg=exerciseAdded`);
}

export async function updateExercise(formData: FormData) {
  const supabase = await createClient();
  const id = str(formData, "id");
  const row = fields(formData);
  if (!row.title) redirect(`/exercises/${id}/edit?msg=missing`);
  const { error } = await supabase.from("exercise").update(row).eq("id", id).neq("source", "import");
  if (error) redirect(`/exercises/${id}/edit?msg=error`);
  revalidatePath(`/exercises/${id}`);
  redirect(`/exercises/${id}?msg=saved`);
}

export async function deleteExercise(formData: FormData) {
  const supabase = await createClient();
  const id = str(formData, "id");
  const { error } = await supabase.from("exercise").delete().eq("id", id).neq("source", "import");
  if (error) redirect(`/exercises/${id}/edit?msg=error`);
  revalidatePath("/exercises");
  redirect("/exercises?mine=1&msg=removed");
}
