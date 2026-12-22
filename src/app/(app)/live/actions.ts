"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Live matches: start a game, follow an event, remove a game started by mistake.
// The database functions check who may do it (club members, event coaches, selection staff).

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function startLiveGame(formData: FormData) {
  const { supabase } = await client();
  const eventId = str(formData, "event_id");
  const playerId = str(formData, "player_id");
  const table = Number(str(formData, "table_no")) || null;
  const bestOf = Number(str(formData, "best_of")) || 5;
  const doubles = str(formData, "doubles") === "on";
  const partner = str(formData, "partner_id");
  if (!eventId || !playerId || (doubles && (!partner || partner === playerId))) redirect(`/live/${eventId}?msg=missing`);
  const { data, error } = await supabase.rpc("live_start", {
    p_event: eventId,
    p_player: playerId,
    p_opponent: str(formData, "opponent") || undefined,
    p_table: table ?? undefined,
    p_best_of: [3, 5, 7].includes(bestOf) ? bestOf : 5,
    ...(doubles && { p_doubles: true, p_partner: partner, p_opponent2: str(formData, "opponent2") || undefined }),
  });
  if (error || !data) redirect(`/live/${eventId}?msg=${error?.code === "42501" ? "notAllowed" : "error"}`);
  revalidatePath(`/live/${eventId}`);
  redirect(`/live/game/${data}`);
}

export async function toggleLiveFollow(formData: FormData) {
  const { supabase, userId } = await client();
  const eventId = str(formData, "event_id");
  if (str(formData, "follow") === "1") {
    await supabase.from("live_follow").upsert({ user_id: userId, event_id: eventId });
  } else {
    await supabase.from("live_follow").delete().eq("user_id", userId).eq("event_id", eventId);
  }
  revalidatePath(`/live/${eventId}`);
  redirect(`/live/${eventId}`);
}

export async function deleteLiveGame(formData: FormData) {
  const { supabase } = await client();
  const gameId = str(formData, "game_id");
  const eventId = str(formData, "event_id");
  const { error } = await supabase.rpc("live_delete", { p_game: gameId });
  revalidatePath(`/live/${eventId}`);
  redirect(`/live/${eventId}?msg=${error ? "error" : "removed"}`);
}
