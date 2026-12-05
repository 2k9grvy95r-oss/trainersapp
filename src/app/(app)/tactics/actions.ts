"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseBoard } from "@/lib/board";

// Tactic boards: the coach draws on the table to explain tactics, loose or with a match.
// The database rules decide who may (own boards; boards of a match for its coach/trainers).

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveTacticBoard(formData: FormData) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const id = str(formData, "id");
  const matchId = str(formData, "match_id") || null;
  const data = parseBoard(str(formData, "board"));
  const back = id ? `/tactics/${id}` : `/tactics/new${matchId ? `?match=${matchId}` : ""}`;
  if (!data) redirect(`${back}${back.includes("?") ? "&" : "?"}msg=error`);
  const row = {
    title: str(formData, "title").slice(0, 120),
    data,
    show_player: !!matchId && formData.get("show_player") === "on",
    updated_at: new Date().toISOString(),
  };
  let savedId = id;
  if (id) {
    const { error } = await supabase.from("tactic_board").update(row).eq("id", id);
    if (error) redirect(`${back}?msg=error`);
  } else {
    const { data: created, error } = await supabase.from("tactic_board").insert({ ...row, match_id: matchId }).select("id").single();
    if (error || !created) redirect(`${back}${back.includes("?") ? "&" : "?"}msg=error`);
    savedId = created.id;
  }
  revalidatePath("/tactics");
  redirect(`/tactics/${savedId}?msg=saved`);
}

export async function deleteTacticBoard(formData: FormData) {
  const supabase = await createClient();
  const id = str(formData, "id");
  const { error } = await supabase.from("tactic_board").delete().eq("id", id);
  if (error) redirect(`/tactics/${id}?msg=error`);
  revalidatePath("/tactics");
  redirect("/tactics?msg=removed");
}
