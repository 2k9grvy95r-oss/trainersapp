"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { CARD_TYPES } from "@/lib/exercises";

function back(msg: string, extra = ""): never {
  revalidatePath("/admin/labels");
  redirect(`/admin/labels?msg=${msg}${extra}`);
}

// Accept or reject one proposal, or all pending ones of a card type.
export async function decideLabels(formData: FormData) {
  const supabase = await createClient();
  const exercise = String(formData.get("exercise_id") ?? "") || null;
  const type = String(formData.get("card_type") ?? "");
  const { error } = await supabase.rpc("decide_label_proposals", {
    p_accept: formData.get("accept") === "1",
    p_exercise: exercise,
    p_card_type: (CARD_TYPES as readonly string[]).includes(type) ? type : null,
  });
  const page = String(formData.get("page") ?? "");
  back(error ? "error" : "saved", page ? `&page=${page}` : "");
}

export async function regenerateLabels() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("generate_label_proposals");
  back(error ? "error" : "saved");
}
