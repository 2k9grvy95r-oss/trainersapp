"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

function str(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

// A new invitation link for the group (the old one stops working).
export async function resetInviteLink(formData: FormData) {
  const supabase = await createClient();
  const groupId = str(formData, "group_id");
  const { error } = await supabase.rpc("group_invite_token", { p_group: groupId, p_reset: true });
  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?msg=${error ? "error" : "linkReset"}#invite`);
}

export async function decideJoinRequest(formData: FormData) {
  const supabase = await createClient();
  const groupId = str(formData, "group_id");
  const { error } = await supabase.rpc("decide_join_request", {
    p_request: str(formData, "request_id"),
    p_approve: str(formData, "approve") === "1",
  });
  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?msg=${error ? "error" : "saved"}#requests`);
}

// Someone with the link says which player they are, or whose parent.
export async function requestJoin(formData: FormData) {
  const supabase = await createClient();
  const token = str(formData, "token");
  const year = Number(str(formData, "birth_year"));
  const { data, error } = await supabase.rpc("request_group_join", {
    p_token: token,
    p_first_name: str(formData, "first_name"),
    p_last_name: str(formData, "last_name"),
    p_birth_year: Number.isInteger(year) ? year : 0,
    p_relation: str(formData, "relation"),
  });
  redirect(`/join/${encodeURIComponent(token)}?result=${error ? "error" : String(data)}`);
}
