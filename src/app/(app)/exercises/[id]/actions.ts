"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseVideoUrl } from "@/lib/video";
import { createClient } from "@/lib/supabase/server";

// Each trainer rates the difficulty of an exercise on their own (1-5 stars).
export async function rateDifficulty(formData: FormData) {
  const exerciseId = String(formData.get("exercise_id"));
  const stars = Number(formData.get("stars"));
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;
  await supabase.from("exercise_difficulty").upsert({
    exercise_id: exerciseId,
    user_id: data.user.id,
    stars,
    updated_at: new Date().toISOString(),
  });
  revalidatePath(`/exercises/${exerciseId}`);
}

export async function toggleFavorite(formData: FormData) {
  const exerciseId = String(formData.get("exercise_id"));
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;
  const { data: existing } = await supabase
    .from("exercise_favorite")
    .select("exercise_id")
    .eq("exercise_id", exerciseId)
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (existing) {
    await supabase.from("exercise_favorite").delete().eq("exercise_id", exerciseId).eq("user_id", data.user.id);
  } else {
    await supabase.from("exercise_favorite").insert({ exercise_id: exerciseId, user_id: data.user.id });
  }
  revalidatePath(`/exercises/${exerciseId}`);
}

// A YouTube or Vimeo link on a card (whoever may edit the card: admin for the shared bank).
export async function addVideo(formData: FormData) {
  const exerciseId = String(formData.get("exercise_id"));
  const ref = parseVideoUrl(String(formData.get("url") ?? ""));
  if (!ref) redirect(`/exercises/${exerciseId}?msg=badVideo#videos`);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;
  const { error } = await supabase.from("exercise_video").insert({
    exercise_id: exerciseId,
    provider: ref.provider,
    provider_video_id: ref.id,
    status: "ready",
    uploaded_by: data.user.id,
  });
  revalidatePath(`/exercises/${exerciseId}`);
  redirect(`/exercises/${exerciseId}?msg=${error ? "error" : "videoAdded"}#videos`);
}

export async function removeVideo(formData: FormData) {
  const exerciseId = String(formData.get("exercise_id"));
  const supabase = await createClient();
  await supabase.from("exercise_video").delete().eq("id", String(formData.get("id")));
  revalidatePath(`/exercises/${exerciseId}`);
}

// G3: a trainer checks (and corrects) the machine translation of a shared card.
export async function reviewTranslation(formData: FormData) {
  const id = String(formData.get("exercise_id"));
  const locale = String(formData.get("locale"));
  const get = (k: string) => String(formData.get(k) ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_exercise_translation", {
    p_exercise: id,
    p_locale: locale,
    p_title: get("title"),
    p_instruction: get("instruction"),
    p_ball_paths_text: get("ball_paths_text"),
    p_repeat_from: get("repeat_from"),
    p_variation_text: get("variation_text"),
    p_remarks: get("remarks"),
  });
  revalidatePath(`/exercises/${id}`);
  redirect(`/exercises/${id}?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "translationReviewed"}`);
}
