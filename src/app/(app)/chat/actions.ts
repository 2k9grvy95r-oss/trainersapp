"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}

export async function openGroupChat(formData: FormData) {
  const { supabase } = await client();
  const { data, error } = await supabase.rpc("group_channel", { p_group: String(formData.get("group_id") ?? "") });
  if (error || !data) redirect("/chat?msg=notAllowed");
  redirect(`/chat/${data}`);
}

export async function openDirectChat(formData: FormData) {
  const { supabase } = await client();
  const playerId = String(formData.get("player_id") ?? "");
  const { data, error } = await supabase.rpc("direct_channel", { p_player: playerId });
  if (error || !data) redirect(`/players/${playerId}?msg=notAllowed`);
  redirect(`/chat/${data}`);
}

export async function sendMessage(formData: FormData) {
  const { supabase, userId } = await client();
  const channelId = String(formData.get("channel_id") ?? "");
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const path = `/chat/${channelId}`;
  if (!body) redirect(path);
  const { error } = await supabase.from("chat_message").insert({ channel_id: channelId, author_id: userId, body });
  revalidatePath(path);
  redirect(error ? `${path}?msg=error` : `${path}#end`);
}
