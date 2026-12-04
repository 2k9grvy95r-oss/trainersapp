"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Availability for an interclub match day (player, parent or staff). The database function
// checks who may answer and tells the coaches when somebody cannot play.

function back(formData: FormData) {
  const path = String(formData.get("back") ?? "/");
  return path.startsWith("/") && !path.startsWith("//") ? path : "/";
}

export async function setAvailability(formData: FormData) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const path = back(formData);
  const { error } = await supabase.rpc("set_availability", {
    p_event: String(formData.get("event_id") ?? ""),
    p_player: String(formData.get("player_id") ?? ""),
    p_status: String(formData.get("status") ?? ""),
    p_note: String(formData.get("note") ?? ""),
  });
  const [base, anchor] = path.split("#");
  revalidatePath(base);
  redirect(`${base}?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}${anchor ? `#${anchor}` : ""}`);
}
