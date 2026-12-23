"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { brusselsToday } from "@/lib/live";
import { parseCents } from "@/lib/money";

// Club package 4a "Werking": camps (club, province, wing), criminal-record extracts of trainers,
// surveys and clothing orders. Every write runs as the logged-in user; the database decides.

const UUID = /^[0-9a-f-]{36}$/;
function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function uuid(fd: FormData, name: string) {
  const v = str(fd, name);
  return UUID.test(v) ? v : "00000000-0000-0000-0000-000000000000";
}
function uuids(fd: FormData, name: string) {
  return fd.getAll(name).map(String).filter((v) => UUID.test(v));
}
function date(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
function cents(fd: FormData, name: string) {
  const v = str(fd, name);
  if (!v) return 0;
  const n = parseCents(v);
  return n >= 0 ? n : NaN;
}
function int(fd: FormData, name: string) {
  const n = Number(str(fd, name));
  return Number.isInteger(n) && n > 0 ? n : null;
}
function backTo(fd: FormData, fallback: string) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
}
function done(path: string, msg: string): never {
  revalidatePath(path.split(/[?#]/)[0]);
  const [base, hash] = path.split("#");
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${msg}${hash ? `#${hash}` : ""}`);
}
async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}
function errMsg(error: { code?: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "notAllowed";
  if (error.code === "23505") return "duplicate";
  if (error.code === "22023") return "orderClosed";
  if (error.code === "23514" || error.code === "22P02" || error.code === "22007") return "missing";
  return "error";
}

// --- Camps ----------------------------------------------------------------------------------

export async function saveCamp(fd: FormData) {
  const supabase = await client();
  const id = str(fd, "id");
  const [kind, orgId] = str(fd, "org").split(":");
  const back = backTo(fd, "/camps");
  const row = {
    title: str(fd, "title"),
    details: str(fd, "details") || null,
    starts_on: date(fd, "starts_on"),
    ends_on: date(fd, "ends_on") ?? date(fd, "starts_on"),
    location: str(fd, "location") || null,
    price_cents: cents(fd, "price"),
    max_participants: int(fd, "max"),
    deadline: date(fd, "deadline"),
    open_to_club: str(fd, "open_to_club") === "1",
    open_to_public: str(fd, "open_to_public") === "1",
    iban: str(fd, "iban").replace(/\s+/g, " ").slice(0, 40) || null,
    account_name: str(fd, "account_name").slice(0, 120) || null,
  };
  if (!row.title || !row.starts_on || Number.isNaN(row.price_cents)) done(back, "missing");
  if (UUID.test(id)) {
    const { error } = await supabase.from("camp").update(row).eq("id", id);
    done(back, errMsg(error) ?? "saved");
  }
  if (!["club", "province", "wing"].includes(kind)) done(back, "missing");
  const { data, error } = await supabase
    .from("camp")
    .insert({ ...row, org_kind: kind, org_id: UUID.test(orgId ?? "") ? orgId : "" })
    .select("id")
    .single();
  if (error || !data) done(back, errMsg(error) ?? "error");
  done(`/camps/${data.id}`, "saved");
}

export async function deleteCamp(fd: FormData) {
  const supabase = await client();
  const { error } = await supabase.from("camp").delete().eq("id", uuid(fd, "id"));
  done(error ? backTo(fd, "/camps") : "/camps", errMsg(error) ?? "saved");
}

export async function inviteToCamp(fd: FormData) {
  const supabase = await client();
  const camp = uuid(fd, "camp_id");
  const back = backTo(fd, `/camps/${camp}`);
  const { error } = await supabase.rpc("invite_to_camp", { p_camp: camp, p_groups: uuids(fd, "group"), p_players: uuids(fd, "player") });
  done(back, errMsg(error) ?? "saved");
}

export async function answerCamp(fd: FormData) {
  const supabase = await client();
  const camp = uuid(fd, "camp_id");
  const back = backTo(fd, `/camps#c${camp}`);
  const { error } = await supabase.rpc("answer_camp", {
    p_camp: camp,
    p_player: uuid(fd, "player_id"),
    p_yes: str(fd, "yes") === "1",
    p_note: str(fd, "note") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

// The organiser changes a status (e.g. waiting list -> registered) or marks a payment.
export async function setCampParticipant(fd: FormData) {
  const supabase = await client();
  const camp = uuid(fd, "camp_id");
  const back = backTo(fd, `/camps/${camp}`);
  const player = uuid(fd, "player_id");
  const action = str(fd, "action");
  const q = supabase.from("camp_participant");
  const { error } =
    action === "remove"
      ? await q.delete().eq("camp_id", camp).eq("player_id", player)
      : action === "paid"
        ? await q.update({ paid_at: brusselsToday() }).eq("camp_id", camp).eq("player_id", player)
        : action === "unpaid"
          ? await q.update({ paid_at: null }).eq("camp_id", camp).eq("player_id", player)
          : ["invited", "registered", "waitlist", "declined", "cancelled"].includes(action)
            ? await q.update({ status: action, updated_at: new Date().toISOString() }).eq("camp_id", camp).eq("player_id", player)
            : { error: { code: "23514" } };
  done(back, errMsg(error) ?? "saved");
}

// A part paid by hand for a meal order, clothing or a camp; the database works out what is still open.
export async function addPartPayment(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const cents = parseCents(str(fd, "amount"));
  if (!cents || cents <= 0) done(back, "missing");
  const kind = str(fd, "kind");
  const table = kind === "camp" ? "camp_participant" : kind === "guest" ? "camp_guest" : kind === "apparel" ? "apparel_order" : "event_order";
  const key = kind === "camp" ? { camp_id: uuid(fd, "id"), player_id: uuid(fd, "player_id") } : { id: uuid(fd, "id") };
  const { data: row } = await supabase.from(table).select("paid_hand_cents").match(key).maybeSingle();
  if (!row) done(back, "notAllowed");
  const { data, error } = await supabase.from(table).update({ paid_hand_cents: row!.paid_hand_cents + cents! }).match(key).select("paid_cents");
  done(back, errMsg(error) ?? (data?.length ? "saved" : "notAllowed"));
}

// --- Criminal-record extracts --------------------------------------------------------------

export async function addCertificate(fd: FormData) {
  const supabase = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/certificates`);
  const issued = date(fd, "issued_on");
  if (!issued) done(back, "missing");
  const { error } = await supabase
    .from("trainer_certificate")
    .insert({ club_id: club, user_id: uuid(fd, "user_id"), issued_on: issued, note: str(fd, "note") || null });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteCertificate(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("trainer_certificate").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// --- Surveys -----------------------------------------------------------------------------------

// One question per line; a line starting with "*" is a 1-5 score, "?" a yes/no, others open text.
function parseQuestions(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((l) =>
      l.startsWith("*")
        ? { q: l.slice(1).trim().slice(0, 300), type: "scale" }
        : l.startsWith("?")
          ? { q: l.slice(1).trim().slice(0, 300), type: "yesno" }
          : { q: l.slice(0, 300), type: "text" },
    )
    .filter((x) => x.q);
}

export async function saveSurvey(fd: FormData) {
  const supabase = await client();
  const club = uuid(fd, "club_id");
  const id = str(fd, "id");
  const back = backTo(fd, `/club/${club}/surveys`);
  const questions = parseQuestions(str(fd, "questions"));
  const row = {
    title: str(fd, "title"),
    intro: str(fd, "intro") || null,
    questions,
    tag_ids: uuids(fd, "tag"),
    anonymous: str(fd, "anonymous") === "1",
    open_until: date(fd, "open_until"),
  };
  if (!row.title || !questions.length) done(back, "missing");
  const { error } = UUID.test(id)
    ? await supabase.from("survey").update(row).eq("id", id)
    : await supabase.from("survey").insert({ ...row, club_id: club });
  done(back, errMsg(error) ?? "saved");
}

export async function sendSurvey(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("send_survey", { p_survey: uuid(fd, "id") });
  done(back, errMsg(error) ?? "mailingSent");
}

// After sending: title, introduction and last day can change, the questions stay.
export async function editSentSurvey(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("edit_sent_survey", {
    p_survey: uuid(fd, "id"), p_title: str(fd, "title"), p_intro: str(fd, "intro"), p_open_until: date(fd, "open_until"),
  });
  done(back, errMsg(error) ?? "saved");
}

// Close, reopen, remind or delete a survey that was sent.
export async function manageSurvey(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const action = str(fd, "do");
  const { data, error } = await supabase.rpc("manage_survey", { p_survey: uuid(fd, "id"), p_action: action });
  if (action === "remind") done(back, error?.code === "22023" ? "surveyRemindWait" : (errMsg(error) ?? (data ? "remindersSent" : "surveyAllAnswered")));
  done(back, errMsg(error) ?? (action === "delete" ? "removed" : "saved"));
}

export async function deleteSurvey(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("survey").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function answerSurvey(fd: FormData) {
  const supabase = await client();
  const id = uuid(fd, "survey_id");
  const back = `/survey/${id}`;
  const n = Number(str(fd, "n")) || 0;
  const answers = Array.from({ length: Math.min(n, 30) }, (_, i) => str(fd, `a${i}`).slice(0, 2000));
  const { error } = await supabase.rpc("answer_survey", { p_survey: id, p_answers: answers });
  done(back, errMsg(error) ?? "saved");
}

// --- Clothing ----------------------------------------------------------------------------------

export async function saveApparelProject(fd: FormData) {
  const supabase = await client();
  const club = uuid(fd, "club_id");
  const id = str(fd, "id");
  const back = backTo(fd, `/club/${club}/apparel`);
  const row = {
    title: str(fd, "title"),
    details: str(fd, "details") || null,
    open_until: date(fd, "open_until"),
    open: str(fd, "open") !== "0",
  };
  if (!row.title) done(back, "missing");
  const { error } = UUID.test(id)
    ? await supabase.from("apparel_project").update(row).eq("id", id)
    : await supabase.from("apparel_project").insert({ ...row, club_id: club });
  done(back, errMsg(error) ?? "saved");
}

// Tell all players and parents of the club, once per order round.
export async function announceApparel(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("announce_apparel", { p_project: uuid(fd, "id") });
  done(back, errMsg(error) ?? "membersNotified");
}

export async function deleteApparelProject(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("apparel_project").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function saveApparelItem(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const price = cents(fd, "price");
  const name = str(fd, "name");
  if (!name || Number.isNaN(price)) done(back, "missing");
  const sizes = str(fd, "sizes")
    .split(/[,;\s]+/)
    .map((x) => x.trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 20);
  const { error } = await supabase.from("apparel_item").insert({ project_id: uuid(fd, "project_id"), name, price_cents: price, sizes });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteApparelItem(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("apparel_item").delete().eq("id", uuid(fd, "id"));
  done(back, error?.code === "23503" ? "duplicate" : (errMsg(error) ?? "saved"));
}

export async function placeApparelOrder(fd: FormData) {
  const supabase = await client();
  const project = uuid(fd, "project_id");
  const back = backTo(fd, "/club");
  const items = uuids(fd, "item");
  const lines = items
    .map((item, i) => ({
      item,
      size: String(fd.getAll("size")[i] ?? "").slice(0, 20),
      quantity: Math.max(0, Math.min(50, Number(fd.getAll("quantity")[i]) || 0)),
      print: String(fd.getAll("print")[i] ?? "").slice(0, 30),
    }))
    .filter((l) => l.quantity > 0);
  const { error } = await supabase.rpc("place_apparel_order", { p_project: project, p_player: uuid(fd, "player_id"), p_lines: lines });
  done(back, errMsg(error) ?? "saved");
}

export async function setApparelOrder(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const today = brusselsToday();
  const action = str(fd, "action");
  const patch =
    action === "paid" ? { paid_at: today } : action === "unpaid" ? { paid_at: null } : action === "delivered" ? { delivered_at: today } : { delivered_at: null };
  const { error } = await supabase.from("apparel_order").update(patch).eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// --- Recurring club activities and the public club page ---------------------------------------

function time(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^\d{2}:\d{2}$/.test(v) ? v : null;
}

// A new activity, or (with an id) a change to an existing one.
export async function saveActivity(fd: FormData) {
  const supabase = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/activities`);
  const every = Number(str(fd, "every_weeks"));
  const row = {
    club_id: club,
    title: str(fd, "title"),
    details: str(fd, "details") || null,
    location: str(fd, "location") || null,
    starts_on: date(fd, "starts_on"),
    ends_on: date(fd, "ends_on"),
    every_weeks: every >= 1 && every <= 8 ? every : null,
    start_time: time(fd, "start_time"),
    end_time: time(fd, "end_time"),
    tag_ids: uuids(fd, "tag"),
    public: str(fd, "public") === "1",
  };
  if (!row.title || !row.starts_on) done(back, "missing");
  const id = str(fd, "id");
  if (!id) {
    const { error } = await supabase.from("club_activity").insert(row);
    done(back, errMsg(error) ?? "saved");
  }
  // Skipped dates stay skipped as long as they are ticked in the form.
  const skip_dates = fd.getAll("skip").map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const { data, error } = await supabase
    .from("club_activity").update({ ...row, skip_dates }).eq("id", uuid(fd, "id")).eq("club_id", club).select("id");
  done(back, errMsg(error) ?? (data?.length ? "saved" : "notAllowed"));
}

export async function deleteActivity(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("club_activity").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// Skip one date of a recurring activity (e.g. a holiday).
export async function skipActivityDate(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd, "/club");
  const id = uuid(fd, "id");
  const day = date(fd, "day");
  const { data } = await supabase.from("club_activity").select("skip_dates").eq("id", id).maybeSingle();
  if (!data || !day) done(back, "notAllowed");
  const { error } = await supabase
    .from("club_activity")
    .update({ skip_dates: [...new Set([...(data.skip_dates ?? []), day])] })
    .eq("id", id);
  done(back, errMsg(error) ?? "saved");
}

export async function savePublicPage(fd: FormData) {
  const supabase = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/activities`);
  const { error } = await supabase
    .from("club_public")
    .upsert({ club_id: club, enabled: str(fd, "enabled") === "1", intro: str(fd, "intro").slice(0, 1000) || null, updated_at: new Date().toISOString() });
  done(back, errMsg(error) ?? "saved");
}
