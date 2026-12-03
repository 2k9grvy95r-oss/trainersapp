"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { choicesFromForm, RELATIONSHIPS, requestEvidence } from "@/lib/consent";

function str(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}

// Parent, guardian or player (16+) changes the consents in the privacy portal.
export async function saveConsents(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const { ip, userAgent } = await requestEvidence();
  const { error } = await supabase.rpc("set_consents", {
    p_player: playerId,
    p_choices: choicesFromForm(formData),
    p_ip: ip || null,
    p_user_agent: userAgent,
  });
  revalidatePath("/privacy");
  redirect(`/privacy?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "consentSaved"}#player-${playerId}`);
}

// Club manager adds a parent or guardian to a player.
export async function addGuardian(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const path = `/players/${playerId}`;
  const firstName = str(formData, "first_name");
  const lastName = str(formData, "last_name");
  const email = str(formData, "email").toLowerCase();
  const relationship = str(formData, "relationship");
  if (!firstName || !lastName || !/^[^@\s]+@[^@\s]+$/.test(email)) redirect(`${path}?msg=missing`);
  const { error } = await supabase.from("guardian").insert({
    player_id: playerId,
    first_name: firstName,
    last_name: lastName,
    email,
    relationship: (RELATIONSHIPS as readonly string[]).includes(relationship) ? relationship : "other",
    is_primary: formData.get("is_primary") === "on",
  });
  revalidatePath(path);
  redirect(`${path}?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}`);
}

export async function removeGuardian(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const { error } = await supabase.from("guardian").delete().eq("id", str(formData, "guardian_id"));
  revalidatePath(`/players/${playerId}`);
  redirect(`/players/${playerId}?msg=${error ? "error" : "removed"}`);
}

// Club manager creates a one-time consent link (valid 30 days) for a guardian.
// The token is shown once, in the URL of the result page; only its hash is stored.
export async function createInvitation(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const guardianId = str(formData, "guardian_id");
  const { data, error } = await supabase.rpc("create_consent_invitation", { p_guardian: guardianId });
  if (error || !data) redirect(`/players/${playerId}?msg=${error?.code === "42501" ? "notAllowed" : "error"}`);
  redirect(`/players/${playerId}?invite=${encodeURIComponent(String(data))}&guardian=${guardianId}#guardians`);
}

// --- Right to erasure (GDPR phase 3) --------------------------------------------

// Parent, guardian or the player (16+) asks; the club manager confirms.
export async function requestErasure(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  if (formData.get("sure") !== "on") redirect(`/privacy?msg=missing#player-${playerId}`);
  const { error } = await supabase.rpc("request_erasure", { p_player: playerId, p_reason: str(formData, "reason") });
  revalidatePath("/privacy");
  redirect(`/privacy?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "erasureRequested"}#player-${playerId}`);
}

export async function cancelErasure(formData: FormData) {
  const supabase = await client();
  const back = str(formData, "back") || "/privacy";
  const { error } = await supabase.rpc("cancel_erasure", { p_request: str(formData, "request_id") });
  revalidatePath(back);
  redirect(`${back}?msg=${error ? "error" : "erasureCancelled"}`);
}

export async function confirmErasure(formData: FormData) {
  const supabase = await client();
  const back = str(formData, "back") || "/privacy";
  const { error } = await supabase.rpc("confirm_erasure", { p_request: str(formData, "request_id") });
  revalidatePath(back);
  redirect(`${back}?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "erasureConfirmed"}`);
}
