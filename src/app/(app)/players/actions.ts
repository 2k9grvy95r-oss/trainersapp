"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const REASONS = ["illness", "injury", "school", "other"] as const;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}
function back(playerId: string, msg: string, anchor: string): never {
  revalidatePath(`/players/${playerId}`);
  redirect(`/players/${playerId}?msg=${msg}#${anchor}`);
}

// A player or parent reports an absence (the trainer sees it on the attendance list).
export async function reportAbsence(formData: FormData) {
  const { supabase, userId } = await client();
  const playerId = str(formData, "player_id");
  const from = str(formData, "from_date");
  const to = str(formData, "to_date") || from;
  const reason = str(formData, "reason");
  if (!isDate(from) || !isDate(to) || to < from || !(REASONS as readonly string[]).includes(reason)) back(playerId, "missing", "absences");
  const { error } = await supabase.from("absence").insert({
    player_id: playerId,
    from_date: from,
    to_date: to,
    reason,
    remark: str(formData, "remark") || null,
    reported_by: userId,
  });
  back(playerId, error ? (error.code === "42501" ? "notAllowed" : "error") : "absenceReported", "absences");
}

export async function deleteAbsence(formData: FormData) {
  const { supabase } = await client();
  const playerId = str(formData, "player_id");
  const { error } = await supabase.from("absence").delete().eq("id", str(formData, "id"));
  back(playerId, error ? "error" : "removed", "absences");
}

// Injuries: player, parents and the player's own trainers inside the club (see can_view_injury).
export async function addInjury(formData: FormData) {
  const { supabase, userId } = await client();
  const playerId = str(formData, "player_id");
  const kind = str(formData, "kind");
  const start = str(formData, "start_date");
  const expected = str(formData, "expected_return");
  if (!kind || !isDate(start)) back(playerId, "missing", "injuries");
  const { error } = await supabase.from("injury").insert({
    player_id: playerId,
    kind,
    start_date: start,
    expected_return: isDate(expected) ? expected : null,
    notes: str(formData, "notes") || null,
    created_by: userId,
  });
  back(playerId, error ? (error.code === "42501" ? "notAllowed" : "error") : "saved", "injuries");
}

export async function setInjuryRecovered(formData: FormData) {
  const { supabase } = await client();
  const playerId = str(formData, "player_id");
  const { error } = await supabase
    .from("injury")
    .update({ status: formData.get("recovered") === "true" ? "recovered" : "active" })
    .eq("id", str(formData, "id"));
  back(playerId, error ? "error" : "saved", "injuries");
}
