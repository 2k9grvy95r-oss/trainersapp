"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";

// Enrolling in a tournament (player or parent) and the organiser's settings for it.
// The database decides who may do what and until when.

const UUID = /^[0-9a-f-]{36}$/;
const str = (fd: FormData, name: string) => String(fd.get(name) ?? "").trim();

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}

export async function enrolTournament(fd: FormData) {
  const supabase = await client();
  const on = str(fd, "on") === "1";
  const { error } = await supabase.rpc("tournament_enrol", { p_series: str(fd, "series_id"), p_player: str(fd, "player_id"), p_on: on });
  const back = str(fd, "back") === "/" ? "/" : "/agenda";
  revalidatePath(back);
  // P0001: the regulations do not allow it, with the reason as text (tournament_entry_reason in the database).
  const refused = error?.code === "P0001" && /^[a-zA-Z]+$/.test(error.message) ? `enrol_${error.message}` : null;
  redirect(`${back}?msg=${error ? refused ?? (error.code === "42501" ? "notAllowed" : error.code === "22023" ? "enrolClosed" : "error") : on ? "enrolled" : "unenrolled"}#enrol`);
}

export async function saveTournamentSignup(fd: FormData) {
  const supabase = await client();
  const id = str(fd, "tournament_id");
  if (!UUID.test(id)) redirect("/tournaments");
  const { error } = await supabase.from("tournament_signup").upsert({
    tournament_id: id, is_open: fd.get("is_open") === "on", until_date: str(fd, "until_date") || null, check_rules: fd.get("check_rules") === "on", note: str(fd, "note").slice(0, 1000) || null,
  });
  revalidatePath(`/tournaments/${id}`);
  if (error) {
    const t = await getTranslations("competitionExtra");
    redirect(`/tournaments/${id}?tab=settings&err=${encodeURIComponent(t("signupFailed"))}`);
  }
  redirect(`/tournaments/${id}?tab=settings&msg=saved`);
}
