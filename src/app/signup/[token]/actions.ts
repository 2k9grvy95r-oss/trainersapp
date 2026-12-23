"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";

// Public sign-up form of a club (no account needed): the token in the link is the key.
function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}

export async function submitApplication(fd: FormData) {
  const token = str(fd, "token");
  const back = (msg: string): never => redirect(`/signup/${encodeURIComponent(token)}?msg=${msg}`);
  const email = str(fd, "email");
  if (!str(fd, "first_name") || !str(fd, "last_name") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("missing");
  if (fd.get("consent") !== "on") back("missing");
  const year = Number(str(fd, "birth_year"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_member_application", {
    p_token: token,
    p_first: str(fd, "first_name"),
    p_last: str(fd, "last_name"),
    p_birth_year: year >= 1900 && year <= 2100 ? year : null,
    p_email: email,
    p_phone: str(fd, "phone") || null,
    p_wish: str(fd, "wish") || null,
    p_training: /^[0-9a-f-]{36}$/.test(str(fd, "training")) ? str(fd, "training") : null,
    p_locale: await getLocale(),
  });
  back(error ? (error.code === "54000" ? "tooMany" : error.code === "22023" ? "trialFull" : "error") : str(fd, "training") ? "trialSent" : "applicationSent");
}
