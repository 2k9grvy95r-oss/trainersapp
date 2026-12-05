"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Club section, phase 1: volunteer events, roster, guests, club functions and meal orders.
// Every write runs as the logged-in user; the database decides who may do what.

function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function num(fd: FormData, name: string) {
  const n = Number(str(fd, name).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}
function backTo(fd: FormData, fallback: string) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
}
function done(path: string, msg: string): never {
  const clean = path.split("?")[0];
  revalidatePath(clean);
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}msg=${msg}`);
}
async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}
function errMsg(error: { code?: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "notAllowed";
  if (error.code === "23505") return "duplicate";
  if (error.code === "23P01") return "volunteerFull";
  if (error.code === "P0002") return "unknownUser";
  return "error";
}

// --- Club functions ---------------------------------------------------------

export async function assignFunction(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/volunteer/club/${club}?tab=functions`);
  const email = str(fd, "email");
  const fn = str(fd, "function");
  if (!email || !fn) done(back, "missing");
  const { error } = await supabase.rpc("assign_club_function", { p_club: club, p_email: email, p_function: fn });
  done(back, errMsg(error) ?? "saved");
}

export async function removeFunction(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const { error } = await supabase.from("club_function").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// --- Bank account and interests ---------------------------------------------

export async function saveFinance(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/volunteer/club/${club}?tab=account`);
  const { error } = await supabase.from("club_finance").upsert({
    club_id: club,
    iban: str(fd, "iban").toUpperCase() || null,
    bic: str(fd, "bic").toUpperCase() || null,
    account_name: str(fd, "account_name") || null,
    updated_at: new Date().toISOString(),
  });
  done(back, errMsg(error) ?? "saved");
}

export async function addInterest(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/volunteer/club/${club}?tab=interests`);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const { error } = await supabase.from("volunteer_interest").insert({ club_id: club, name, sort: num(fd, "sort") || 0 });
  done(back, errMsg(error) ?? "saved");
}

export async function removeInterest(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const { error } = await supabase.from("volunteer_interest").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function saveVolunteerProfile(fd: FormData) {
  const { supabase, userId } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, "/volunteer");
  const { error } = await supabase.from("volunteer_profile").upsert({
    club_id: club,
    user_id: userId,
    interests: fd.getAll("interest").map(String),
    availability: str(fd, "availability") || null,
    skills: str(fd, "skills") || null,
    phone: str(fd, "phone") || null,
    updated_at: new Date().toISOString(),
  });
  done(back, errMsg(error) ?? "saved");
}

// --- Events -------------------------------------------------------------------

export async function createEvent(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/volunteer/club/${club}`);
  const title = str(fd, "title");
  const starts = str(fd, "starts_on");
  const ends = str(fd, "ends_on") || starts;
  const template = str(fd, "template_id");
  if (!starts || (!title && !template)) done(back, "missing");
  if (template) {
    const { data, error } = await supabase.rpc("copy_volunteer_event", {
      p_event: template,
      p_starts_on: starts,
      p_title: title,
      p_template: false,
    });
    if (error || !data) done(back, errMsg(error) ?? "error");
    redirect(`/volunteer/${data}?tab=event&msg=volunteerEventCreated`);
  }
  const { data, error } = await supabase
    .from("volunteer_event")
    .insert({ club_id: club, title, starts_on: starts, ends_on: ends < starts ? starts : ends, is_template: str(fd, "is_template") === "on" })
    .select("id")
    .single();
  if (error || !data) done(back, errMsg(error) ?? "error");
  redirect(`/volunteer/${data.id}?tab=event&msg=volunteerEventCreated`);
}

export async function copyEvent(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=copy`);
  const starts = str(fd, "starts_on");
  if (!starts) done(back, "missing");
  const { data, error } = await supabase.rpc("copy_volunteer_event", {
    p_event: id,
    p_starts_on: starts,
    p_title: str(fd, "title"),
    p_template: str(fd, "as_template") === "on",
  });
  if (error || !data) done(back, errMsg(error) ?? "error");
  redirect(`/volunteer/${data}?tab=event&msg=volunteerEventCreated`);
}

export async function saveEvent(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=event`);
  const starts = str(fd, "starts_on");
  const ends = str(fd, "ends_on") || starts;
  const title = str(fd, "title");
  if (!title || !starts) done(back, "missing");
  const { error } = await supabase
    .from("volunteer_event")
    .update({
      title,
      details: str(fd, "details") || null,
      starts_on: starts,
      ends_on: ends < starts ? starts : ends,
      registration_open: str(fd, "registration_open") === "on",
      allow_when_full: str(fd, "allow_when_full") === "on",
      orders_open: str(fd, "orders_open") === "on",
      order_info: str(fd, "order_info") || null,
      manager_id: str(fd, "manager_id") || null,
    })
    .eq("id", id);
  done(back, errMsg(error) ?? "saved");
}

export async function saveEvaluation(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=evaluation`);
  const { error } = await supabase
    .from("volunteer_event")
    .update({ eval_strengths: str(fd, "eval_strengths") || null, eval_improvements: str(fd, "eval_improvements") || null })
    .eq("id", id);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteEvent(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const club = str(fd, "club_id");
  const { error } = await supabase.from("volunteer_event").delete().eq("id", id);
  if (error) done(`/volunteer/${id}?tab=event`, errMsg(error) ?? "error");
  done(`/volunteer/club/${club}`, "removed");
}

// --- Tasks, time blocks, roster -------------------------------------------------

export async function addTask(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=tasks`);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const { count } = await supabase.from("volunteer_task").select("id", { count: "exact", head: true }).eq("event_id", id);
  const { error } = await supabase.from("volunteer_task").insert({ event_id: id, name, sort: (count ?? 0) + 1 });
  done(back, errMsg(error) ?? "saved");
}

export async function addSlot(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=slots`);
  const day = str(fd, "day");
  const from = str(fd, "starts_at");
  const to = str(fd, "ends_at");
  if (!day || !from || !to) done(back, "missing");
  if (to <= from) done(back, "volunteerBadTime");
  const { error } = await supabase.from("volunteer_slot").insert({ event_id: id, day, starts_at: from, ends_at: to });
  done(back, errMsg(error) ?? "saved");
}

export async function removeRow(fd: FormData) {
  const { supabase } = await client();
  const table = str(fd, "table");
  const allowed = ["volunteer_task", "volunteer_slot", "volunteer_todo", "volunteer_guest", "event_menu_item", "event_order_shift", "volunteer_signup"];
  const back = backTo(fd, "/volunteer");
  if (!allowed.includes(table)) done(back, "error");
  const { error } =
    table === "event_menu_item"
      ? await supabase.from(table).update({ active: false }).eq("id", str(fd, "id"))
      : await supabase.from(table).delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// The roster: one number per task x time block (0 = not needed).
export async function saveNeeds(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=roster`);
  const upserts: { event_id: string; slot_id: string; task_id: string; needed: number }[] = [];
  const removes: { slot: string; task: string }[] = [];
  for (const [key, value] of fd.entries()) {
    const m = key.match(/^need:([0-9a-f-]{36}):([0-9a-f-]{36})$/);
    if (!m) continue;
    const n = Math.max(0, Math.min(99, Math.round(Number(String(value).trim() || "0"))));
    if (!Number.isFinite(n)) continue;
    if (n > 0) upserts.push({ event_id: id, slot_id: m[1], task_id: m[2], needed: n });
    else removes.push({ slot: m[1], task: m[2] });
  }
  if (upserts.length) {
    const { error } = await supabase.from("volunteer_need").upsert(upserts, { onConflict: "slot_id,task_id" });
    if (error) done(back, errMsg(error) ?? "error");
  }
  for (const r of removes) {
    await supabase.from("volunteer_need").delete().eq("slot_id", r.slot).eq("task_id", r.task);
  }
  done(back, "saved");
}

// --- Draaiboek ------------------------------------------------------------------

export async function addTodo(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=todos`);
  const title = str(fd, "title");
  if (!title) done(back, "missing");
  const weeks = num(fd, "weeks_before");
  const { error } = await supabase.from("volunteer_todo").insert({
    event_id: id,
    title,
    owner: str(fd, "owner") || null,
    days_before: Number.isFinite(weeks) ? Math.round(weeks * 7) : 0,
    sort: 100,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function setTodoStatus(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const status = str(fd, "status");
  if (!["open", "busy", "done"].includes(status)) done(back, "error");
  const { error } = await supabase.from("volunteer_todo").update({ status }).eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// --- Signing up ------------------------------------------------------------------

export async function signUp(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}`);
  const { error } = await supabase.rpc("volunteer_sign_up", { p_slot: str(fd, "slot_id"), p_task: str(fd, "task_id") });
  done(back, errMsg(error) ?? "volunteerSignedUp");
}

export async function cancelSignup(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const { error } = await supabase.from("volunteer_signup").delete().eq("id", str(fd, "signup_id"));
  done(back, errMsg(error) ?? "volunteerCancelled");
}

// The coordinator puts someone (member by e-mail, or a guest) on the roster.
export async function assignVolunteer(fd: FormData) {
  const { supabase, userId } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=roster`);
  const [slot, task] = str(fd, "cell").split(":");
  const who = str(fd, "who");
  if (!slot || !task || !who) done(back, "missing");
  let row: Record<string, string> = { event_id: id, slot_id: slot, task_id: task, assigned_by: userId };
  if (who.startsWith("guest:")) row = { ...row, guest_id: who.slice(6) };
  else if (who.startsWith("user:")) row = { ...row, user_id: who.slice(5) };
  else done(back, "error");
  const { error } = await supabase.from("volunteer_signup").insert(row);
  done(back, errMsg(error) ?? "saved");
}

// --- Guests and calls ---------------------------------------------------------------

export async function addGuest(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/volunteer/club/${club}?tab=guests`);
  const name = str(fd, "name");
  const email = str(fd, "email");
  if (!name) done(back, "missing");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) done(back, "invalidEmail");
  const { error } = await supabase.from("volunteer_guest").insert({ club_id: club, name, email: email || null, phone: str(fd, "phone") || null });
  done(back, errMsg(error) ?? "saved");
}

export async function sendCall(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=call`);
  const kind = str(fd, "kind");
  const { data, error } = await supabase.rpc("volunteer_send_call", {
    p_event: id,
    p_kind: ["call", "reminder", "thanks"].includes(kind) ? kind : "call",
    p_guests: fd.getAll("guest").map(String),
    p_members: str(fd, "members") === "on",
    p_message: str(fd, "message") || null,
  });
  if (error) done(back, errMsg(error) ?? "error");
  done(`${back}${back.includes("?") ? "&" : "?"}sent=${Number(data ?? 0)}`, "volunteerCallSent");
}

// --- Meal orders ------------------------------------------------------------------------

export async function addMenuItem(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=orders`);
  const name = str(fd, "name");
  const price = num(fd, "price");
  if (!name || !Number.isFinite(price) || price < 0) done(back, "missing");
  const { error } = await supabase.from("event_menu_item").insert({ event_id: id, name, price_cents: Math.round(price * 100), sort: 100 });
  done(back, errMsg(error) ?? "saved");
}

export async function addOrderShift(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "event_id");
  const back = backTo(fd, `/volunteer/${id}?tab=orders`);
  const label = str(fd, "label");
  if (!label) done(back, "missing");
  const { error } = await supabase.from("event_order_shift").insert({ event_id: id, label, sort: 100 });
  done(back, errMsg(error) ?? "saved");
}

export async function setOrderPaid(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const paid = str(fd, "paid") === "1";
  const { error } = await supabase.from("event_order").update({ paid_at: paid ? new Date().toISOString() : null }).eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function cancelOrder(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/volunteer");
  const { error } = await supabase.from("event_order").update({ cancelled_at: new Date().toISOString() }).eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}
