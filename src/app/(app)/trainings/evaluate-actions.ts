"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { applyEvaluate, type EvaluateKind } from "@/lib/evaluate";

// After (or during) a training. The logic lives in lib/evaluate.ts, so forms saved
// offline can be sent later through /api/offline-sync with exactly the same rules.

async function run(kind: EvaluateKind, formData: FormData): Promise<never> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { id, error, anchor } = await applyEvaluate(kind, supabase, data.user.id, formData);
  revalidatePath(`/trainings/${id}/evaluate`);
  redirect(`/trainings/${id}/evaluate?msg=${error ? "error" : "saved"}${anchor}`);
}

export async function saveAttendance(formData: FormData) {
  await run("attendance", formData);
}
export async function saveExerciseRatings(formData: FormData) {
  await run("exerciseRatings", formData);
}
export async function saveAspectRatings(formData: FormData) {
  await run("aspectRatings", formData);
}
export async function saveEvaluation(formData: FormData) {
  await run("evaluation", formData);
}
