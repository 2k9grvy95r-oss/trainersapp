"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Personal goals of a player. Only staff of the player may write (row rules in the database).

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}

function done(playerId: string, msg: string): never {
  revalidatePath(`/players/${playerId}`);
  redirect(`/players/${playerId}?msg=${msg}#goals`);
}

// "12a, 45 107b" → exercise ids (shared bank or the trainer's own exercises).
async function exerciseIds(supabase: Awaited<ReturnType<typeof createClient>>, raw: string) {
  const ids: string[] = [];
  for (const token of raw.split(/[\s,;]+/).filter(Boolean).slice(0, 10)) {
    const m = token.match(/^(\d+)([a-d])?$/i);
    if (!m) continue;
    let q = supabase.from("exercise").select("id").eq("number", Number(m[1])).eq("active", true);
    q = m[2] ? q.eq("variant", m[2].toLowerCase()) : q.order("variant", { nullsFirst: true });
    const { data } = await q.order("owner_id", { nullsFirst: true }).limit(1).maybeSingle();
    if (data) ids.push(data.id as string);
  }
  return [...new Set(ids)];
}

export async function addGoal(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const title = str(formData, "title").slice(0, 120);
  if (!playerId || !title) done(playerId, "missing");
  const { data, error } = await supabase
    .from("player_goal")
    .insert({
      player_id: playerId,
      title,
      note: str(formData, "note").slice(0, 1000) || null,
      target_date: str(formData, "target_date") || null,
    })
    .select("id")
    .single();
  if (error || !data) done(playerId, error?.code === "42501" ? "notAllowed" : "error");
  const ids = await exerciseIds(supabase, str(formData, "exercises"));
  if (ids.length) await supabase.from("player_goal_exercise").insert(ids.map((exercise_id) => ({ goal_id: data.id, exercise_id })));
  done(playerId, "saved");
}

export async function updateGoal(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const goalId = str(formData, "goal_id");
  const patch: Record<string, unknown> = {};
  const status = str(formData, "status");
  if (["open", "achieved", "dropped"].includes(status)) patch.status = status;
  const progress = Number(str(formData, "progress"));
  if (progress >= 1 && progress <= 5) patch.progress = progress;
  if (!Object.keys(patch).length) done(playerId, "missing");
  const { error } = await supabase.from("player_goal").update(patch).eq("id", goalId);
  done(playerId, error ? "error" : "saved");
}

export async function deleteGoal(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const { error } = await supabase.from("player_goal").delete().eq("id", str(formData, "goal_id"));
  done(playerId, error ? "error" : "removed");
}
