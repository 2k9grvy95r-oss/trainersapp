"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { int, str } from "@/lib/form-actions";
import { createClient } from "@/lib/supabase/server";

// Public page of a camp (no account needed): the token in the link is the key, and a guest has an own token.
const path = (fd: FormData) => `/camp/${encodeURIComponent(str(fd, "token"))}`;

export async function registerGuest(fd: FormData) {
  const year = int(fd, "birth_year", 1900);
  const email = str(fd, "email");
  if (!str(fd, "first_name") || !str(fd, "last_name") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || fd.get("consent") !== "on") redirect(`${path(fd)}?msg=missing`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("register_camp_guest", {
    p_token: str(fd, "token"), p_first: str(fd, "first_name"), p_last: str(fd, "last_name"), p_birth_year: year && year <= 2100 ? year : null,
    p_email: email, p_phone: str(fd, "phone") || null, p_club: str(fd, "club") || null, p_note: str(fd, "note") || null, p_locale: await getLocale(),
  });
  if (error || !data) redirect(`${path(fd)}?msg=${error?.code === "54000" ? "tooMany" : error?.code === "23505" ? "guestTwice" : "error"}`);
  redirect(`${path(fd)}?g=${data}`);
}

export async function cancelGuest(fd: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_camp_guest", { p_guest: str(fd, "guest") });
  redirect(`${path(fd)}?g=${encodeURIComponent(str(fd, "guest"))}${error ? "&msg=error" : ""}`);
}
