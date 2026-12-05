"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { CONTEXT_COOKIE } from "@/lib/context";
import { isLocale, LOCALE_COOKIE } from "@/i18n/config";

const YEAR = 60 * 60 * 24 * 365;

export async function switchContext(formData: FormData) {
  const key = String(formData.get("context") ?? "");
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  (await cookies()).set(CONTEXT_COOKIE, key, { path: "/", maxAge: YEAR, sameSite: "lax" });
  await supabase.from("profile").update({ last_context: key }).eq("id", data.user.id);
  revalidatePath("/", "layout");
  redirect("/");
}

export async function setLocale(formData: FormData) {
  const locale = String(formData.get("locale") ?? "");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: YEAR, sameSite: "lax" });
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) await supabase.from("profile").update({ locale }).eq("id", data.user.id);
  revalidatePath("/", "layout");
}

export async function updateName(formData: FormData) {
  const fullName = String(formData.get("full_name") ?? "").trim();
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user || !fullName) return;
  await supabase.from("profile").update({ full_name: fullName }).eq("id", data.user.id);
  revalidatePath("/me");
}

// Set or change the own password, so the user can also log in with e-mail + password.
// Forgotten password: log in with an e-mail link, then set a new one here.
export async function setPassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  if (password.length < 8) redirect("/me?tab=account&msg=passwordShort");
  if (password !== confirm) redirect("/me?tab=account&msg=passwordMismatch");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    console.error("updateUser password failed:", error.status, error.code, error.message);
    const weak = error.code === "weak_password" || error.code === "same_password";
    redirect(`/me?tab=account&msg=${weak ? "passwordWeak" : "error"}`);
  }
  redirect("/me?tab=account&msg=passwordSet");
}

// A new secret calendar link; the old one stops working.
export async function resetCalendarLink() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("my_calendar_token", { p_reset: true });
  revalidatePath("/me");
  redirect(`/me?tab=calendar&msg=${error ? "error" : "calendarReset"}`);
}
