"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { choicesFromForm, requestEvidence } from "@/lib/consent";

// Public consent link: no login needed, the one-time token is the key.
export async function submitConsent(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const supabase = await createClient();
  const { ip, userAgent } = await requestEvidence();
  const { error } = await supabase.rpc("submit_consent_invitation", {
    p_token: token,
    p_choices: choicesFromForm(formData),
    p_ip: ip || null,
    p_user_agent: userAgent,
  });
  redirect(`/consent/done?status=${error ? "invalid" : "ok"}`);
}
