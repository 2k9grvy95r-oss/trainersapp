"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isStroke } from "@/lib/technique";
import { requireUser } from "@/lib/supabase/server";
import { parseVideoUrl } from "@/lib/video";

// Films next to a stroke: only the admin (row level security decides).
function strokePath(fd: FormData) {
  const stroke = String(fd.get("stroke") ?? "");
  if (!isStroke(stroke)) redirect("/guide/technique");
  return { stroke, path: `/guide/technique/${stroke}` };
}

export async function addTechniqueVideo(fd: FormData) {
  const { stroke, path } = strokePath(fd);
  const ref = parseVideoUrl(String(fd.get("url") ?? ""));
  if (!ref) redirect(`${path}?msg=badVideo`);
  const { supabase } = await requireUser();
  const { error } = await supabase.from("technique_video").insert({ stroke, provider: ref.provider, provider_video_id: ref.id });
  revalidatePath(path);
  redirect(`${path}?msg=${error ? (error.code === "23505" ? "duplicate" : "notAllowed") : "videoAdded"}`);
}

export async function removeTechniqueVideo(fd: FormData) {
  const { path } = strokePath(fd);
  const { supabase } = await requireUser();
  const { error } = await supabase.from("technique_video").delete().eq("id", String(fd.get("id") ?? ""));
  revalidatePath(path);
  redirect(`${path}?msg=${error ? "error" : "removed"}`);
}
