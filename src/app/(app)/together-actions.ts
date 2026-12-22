"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseResult } from "@/lib/fitness";

// "Ik kom / ik kom niet", physical tests, self-evaluation, lifts and polls. Every write runs as
// the logged-in user; the database decides who may do what.

const UUID = /^[0-9a-f-]{36}$/;
const str = (fd: FormData, name: string) => String(fd.get(name) ?? "").trim();
const uuid = (fd: FormData, name: string) => (UUID.test(str(fd, name)) ? str(fd, name) : null);
const stars = (fd: FormData, name: string) => {
  const n = Number(str(fd, name));
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}
function done(fd: FormData, fallback: string, msg: string | null, hash = ""): never {
  const b = str(fd, "back");
  const path = b.startsWith("/") && !b.startsWith("//") ? b : fallback;
  revalidatePath(path.split(/[?#]/)[0]);
  redirect(`${path}${msg ? `${path.includes("?") ? "&" : "?"}msg=${msg}` : ""}${hash}`);
}
function errMsg(error: { code?: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "notAllowed";
  if (error.code === "22023" || error.code === "23514" || error.code === "22P02") return "missing";
  return "error";
}

export async function answerTraining(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("answer_training", {
    p_training: uuid(fd, "training_id"), p_player: uuid(fd, "player_id"), p_coming: str(fd, "coming") === "1",
  });
  done(fd, "/agenda", error ? (error.code === "42501" ? "notAllowed" : "error") : null, "#trainings");
}

export async function remindRsvp(fd: FormData) {
  const supabase = await client();
  const id = uuid(fd, "training_id");
  const { data, error } = await supabase.rpc("remind_rsvp", { p_training: id });
  done(fd, `/trainings/${id}`, error?.code === "22023" ? "rsvpRemindWait" : (errMsg(error) ?? (data ? "remindersSent" : "surveyAllAnswered")));
}

export async function setGroupRsvpReminder(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("set_group_rsvp_reminder", { p_group: uuid(fd, "group_id"), p_on: str(fd, "on") === "1" });
  done(fd, "/trainings", errMsg(error) ?? "saved");
}

export async function saveSelfRating(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("save_self_rating", {
    p_training: uuid(fd, "training_id"), p_player: uuid(fd, "player_id"),
    p_technique: stars(fd, "technique"), p_physical: stars(fd, "physical"), p_mental: stars(fd, "mental"), p_behaviour: stars(fd, "behaviour"),
    p_note: str(fd, "note"),
  });
  done(fd, "/agenda", errMsg(error) ?? "saved");
}

// One test on one day for a whole group; an empty field leaves what was saved before.
export async function saveFitness(fd: FormData) {
  const supabase = await client();
  const group = uuid(fd, "group_id");
  const test = uuid(fd, "test_id");
  const date = str(fd, "tested_on");
  if (!test || !/^\d{4}-\d{2}-\d{2}$/.test(date)) done(fd, `/groups/${group}/tests`, "missing");
  const rows = [];
  for (const [name, raw] of fd.entries()) {
    const player = name.startsWith("v_") ? name.slice(2) : "";
    if (!UUID.test(player) || !String(raw).trim()) continue;
    const value = parseResult(String(raw));
    if (value === null) done(fd, `/groups/${group}/tests`, "badNumber");
    rows.push({ player_id: player, test_id: test, tested_on: date, value });
  }
  if (!rows.length) done(fd, `/groups/${group}/tests`, "missing");
  const { error } = await supabase.from("fitness_result").upsert(rows, { onConflict: "player_id,test_id,tested_on" });
  done(fd, `/groups/${group}/tests`, errMsg(error) ?? "saved");
}

export async function deleteFitness(fd: FormData) {
  const supabase = await client();
  const { data, error } = await supabase.from("fitness_result").delete().eq("id", uuid(fd, "id")).select("id");
  done(fd, "/", errMsg(error) ?? (data?.length ? "removed" : "notAllowed"));
}

export async function addRide(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("add_ride", {
    p_training: uuid(fd, "training_id"), p_event: uuid(fd, "event_id"), p_kind: str(fd, "kind") === "ask" ? "ask" : "offer",
    p_seats: Number(str(fd, "seats")) || 1, p_note: str(fd, "note"), p_player: uuid(fd, "player_id"),
  });
  done(fd, "/agenda", errMsg(error) ?? "saved");
}

export async function replyRide(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("reply_ride", { p_ride: uuid(fd, "ride_id"), p_join: str(fd, "join") === "1", p_player: uuid(fd, "player_id") });
  done(fd, "/agenda", error?.code === "22023" ? "volunteerFull" : (errMsg(error) ?? "saved"));
}

export async function removeRide(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("remove_ride", { p_ride: uuid(fd, "ride_id") });
  done(fd, "/agenda", errMsg(error) ?? "removed");
}

export async function createPoll(fd: FormData) {
  const supabase = await client();
  const channel = uuid(fd, "channel_id");
  const { error } = await supabase.rpc("create_poll", {
    p_channel: channel, p_question: str(fd, "question"), p_options: str(fd, "options").split(/\r?\n/).slice(0, 10), p_multiple: str(fd, "multiple") === "1",
  });
  done(fd, `/chat/${channel}`, errMsg(error), error ? "" : "#end");
}

export async function votePoll(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("vote_poll", { p_poll: uuid(fd, "poll_id"), p_options: fd.getAll("option").map(Number).filter(Number.isInteger) });
  done(fd, "/chat", errMsg(error), error ? "" : `#p${uuid(fd, "poll_id")}`);
}

export async function closePoll(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.rpc("close_poll", { p_poll: uuid(fd, "poll_id") });
  done(fd, "/chat", errMsg(error), error ? "" : `#p${uuid(fd, "poll_id")}`);
}
