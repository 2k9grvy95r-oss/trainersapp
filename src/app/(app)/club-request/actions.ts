"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function requestClubManager(formData: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_club_manager", {
    p_club: String(formData.get("club_id") ?? ""),
    p_message: String(formData.get("message") ?? ""),
  });
  revalidatePath("/club-request");
  const msg = error ? "error" : data === "requested" ? "clubRequestSent" : data === "too_many" ? "tooMany" : String(data);
  redirect(`/club-request?msg=${msg}`);
}

export async function decideClubManager(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_club_manager_request", {
    p_request: String(formData.get("request_id") ?? ""),
    p_approve: formData.get("approve") === "1",
  });
  revalidatePath("/club-requests");
  redirect(`/club-requests?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}`);
}
