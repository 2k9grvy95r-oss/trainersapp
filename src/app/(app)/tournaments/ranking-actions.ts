"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { client, int, str, uuid, uuids } from "@/lib/form-actions";
import { refreshRankings } from "@/lib/tournament/season-server.ts";

// Rankings over several tournaments. The database checks for whom you may organise.

const page = (id: string) => `/tournaments/rankings/${id}`;

export async function createRanking(fd: FormData) {
  const { supabase } = await client();
  const [org_type, org_id] = str(fd, "owner").split(":");
  const { data, error } = await supabase.from("tournament_ranking").insert({ org_type, org_id, name: str(fd, "name").slice(0, 120) }).select("id").single();
  revalidatePath("/tournaments");
  redirect(error ? `/tournaments?err=${encodeURIComponent(error.message.slice(0, 200))}` : `${page(data.id)}?msg=saved`);
}

/** Name, points, and which tournaments count. */
export async function saveRanking(fd: FormData) {
  const { supabase } = await client();
  const id = uuid(fd, "ranking_id");
  const points = str(fd, "points").split(/[^0-9]+/).filter(Boolean).map(Number).slice(0, 64);
  const { error } = await supabase.from("tournament_ranking").update({
    name: str(fd, "name").slice(0, 120), best: Math.min(int(fd, "best") ?? 8, 50), per_series: str(fd, "per_series") !== "0",
    points: str(fd, "scheme") === "own" && points.length ? points : null,
  }).eq("id", id);
  let err = error;
  const want = new Set(uuids(fd, "tournaments"));
  const { data: now } = await supabase.from("tournament_ranking_tournament").select("tournament_id").eq("ranking_id", id);
  const have = new Set((now ?? []).map((r) => r.tournament_id as string));
  // Only what was on the screen: a tournament somebody else runs is not removed by accident.
  const gone = uuids(fd, "shown").filter((t) => have.has(t) && !want.has(t));
  const added = [...want].filter((t) => !have.has(t));
  if (!err && gone.length) ({ error: err } = await supabase.from("tournament_ranking_tournament").delete().eq("ranking_id", id).in("tournament_id", gone));
  if (!err && added.length) ({ error: err } = await supabase.from("tournament_ranking_tournament").insert(added.map((tournament_id) => ({ ranking_id: id, tournament_id }))));
  if (!err) await refreshRankings(supabase, { ranking: id });
  revalidatePath(page(id));
  redirect(`${page(id)}?${err ? `err=${encodeURIComponent(err.message.slice(0, 200))}` : "msg=saved"}`);
}

export async function deleteRanking(fd: FormData) {
  const { supabase } = await client();
  await supabase.from("tournament_ranking").delete().eq("id", uuid(fd, "ranking_id"));
  revalidatePath("/tournaments");
  redirect("/tournaments?msg=saved");
}
