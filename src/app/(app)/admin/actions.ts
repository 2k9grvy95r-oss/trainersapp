"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// TabT login for the nightly import. The password goes straight into Supabase Vault
// (encrypted) and is never sent back to the browser.
export async function saveTabtCredentials(formData: FormData) {
  const supabase = await createClient();
  const account = String(formData.get("account") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const { error } = await supabase.rpc("set_tabt_credentials", { p_account: account, p_password: password });
  revalidatePath("/admin");
  redirect(`/admin?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}`);
}

export async function clearTabtCredentials() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("clear_tabt_credentials");
  revalidatePath("/admin");
  redirect(`/admin?msg=${error ? "error" : "removed"}`);
}
