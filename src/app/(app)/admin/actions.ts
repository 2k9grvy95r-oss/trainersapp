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

export async function saveSmtpSettings(formData: FormData) {
  const supabase = await createClient();
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const port = Number(get("port")) || 465;
  const { error } = await supabase.rpc("set_smtp_settings", {
    p_host: get("host"),
    p_port: port,
    p_user: get("user"),
    p_from: get("from") || get("user"),
    p_password: String(formData.get("password") ?? ""),
    p_site_url: get("site_url") || null,
  });
  revalidatePath("/admin");
  redirect(`/admin?msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}#mail`);
}

export async function clearTabtCredentials() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("clear_tabt_credentials");
  revalidatePath("/admin");
  redirect(`/admin?msg=${error ? "error" : "removed"}`);
}

// --- Seasons ----------------------------------------------------------------

export async function createSeason(formData: FormData) {
  const supabase = await createClient();
  const name = String(formData.get("name") ?? "").trim();
  const starts = String(formData.get("starts_on") ?? "");
  const ends = String(formData.get("ends_on") ?? "");
  if (!name || !starts || !ends || ends <= starts) redirect("/admin?msg=missing#seasons");
  const { error } = await supabase.from("season").insert({ name, starts_on: starts, ends_on: ends });
  revalidatePath("/admin");
  redirect(`/admin?msg=${error ? (error.code === "23505" ? "duplicate" : "error") : "saved"}#seasons`);
}

export async function setCurrentSeason(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_current_season", { p_season: String(formData.get("season_id") ?? "") });
  revalidatePath("/", "layout");
  redirect(`/admin?msg=${error ? "error" : "seasonSwitched"}#seasons`);
}
