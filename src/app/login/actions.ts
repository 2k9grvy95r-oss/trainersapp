"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { JOIN_COOKIE, JOIN_TOKEN_RE } from "@/lib/join";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site";

export type LoginState = { status: "idle" | "sent" | "error"; message?: string };


export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  if (!email) return { status: "error", message: "email" };
  let supabase;
  try {
    supabase = await createClient();
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${await siteUrl()}/auth/callback`, shouldCreateUser: true },
  });
  if (error) {
    console.error("signInWithOtp failed:", error.status, error.message);
    return { status: "error", message: `${error.status ?? ""} ${error.message}`.trim() };
  }
  return { status: "sent" };
}

export async function signInWithPassword(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { status: "error", message: error.message };
  await supabase.rpc("log_login", { p_method: "password" });
  const store = await cookies();
  const join = store.get(JOIN_COOKIE)?.value;
  if (join) store.delete(JOIN_COOKIE);
  redirect(join && JOIN_TOKEN_RE.test(join) ? `/join/${join}` : "/");
}
