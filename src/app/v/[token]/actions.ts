"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Personal volunteer link for people without an account: the token is the key.
function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function back(token: string, msg: string): never {
  redirect(`/v/${encodeURIComponent(token)}?msg=${msg}`);
}

export async function guestSignUp(fd: FormData) {
  const token = str(fd, "token");
  const supabase = await createClient();
  const { error } = await supabase.rpc("guest_volunteer_sign_up", { p_token: token, p_slot: str(fd, "slot_id"), p_task: str(fd, "task_id") });
  back(token, error ? (error.code === "23P01" ? "volunteerFull" : "error") : "volunteerSignedUp");
}

export async function guestCancel(fd: FormData) {
  const token = str(fd, "token");
  const supabase = await createClient();
  const { error } = await supabase.rpc("guest_volunteer_cancel", { p_token: token, p_signup: str(fd, "signup_id") });
  back(token, error ? "error" : "volunteerCancelled");
}
