"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isOrgType } from "@/lib/club";
import { brusselsToday } from "@/lib/live";

// Club section, phases 2-4: interclub, fees and bookkeeping, board.
// Every write runs as the logged-in user; the database decides who may do what.

function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function cents(fd: FormData, name: string) {
  const n = Number(str(fd, name).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
function backTo(fd: FormData, fallback: string) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
}
function done(path: string, msg: string): never {
  revalidatePath(path.split("?")[0]);
  redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${msg}`);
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
  if (error.code === "P0002") return "unknownUser";
  if (error.code === "23514" || error.code === "22023" || error.code === "22P02") return "missing";
  return "error";
}
function org(fd: FormData) {
  const type = str(fd, "org_type");
  const id = str(fd, "org_id");
  if (!isOrgType(type) || !/^[0-9a-f-]{36}$/.test(id)) redirect("/club");
  return { org_type: type, org_id: id };
}
function url(fd: FormData, name: string) {
  const u = str(fd, name);
  return /^https?:\/\/\S+$/.test(u) ? u : null;
}

// --- Interclub -------------------------------------------------------------------

export async function saveTeam(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/club/${club}/interclub?tab=teams`);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const size = Math.max(1, Math.min(6, Number(str(fd, "size")) || 4));
  const row = { club_id: club, name, division: str(fd, "division") || null, size, season_id: str(fd, "season_id") || null };
  const id = str(fd, "id");
  const { error } = id
    ? await supabase.from("interclub_team").update(row).eq("id", id)
    : await supabase.from("interclub_team").insert(row);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteTeam(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("interclub_team").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function setTeamPlayers(fd: FormData) {
  const { supabase } = await client();
  const team = str(fd, "team_id");
  const back = backTo(fd, "/club");
  const players = fd.getAll("player").map(String).filter((p) => /^[0-9a-f-]{36}$/.test(p));
  const { error: delError } = await supabase.from("interclub_team_player").delete().eq("team_id", team);
  if (delError) done(back, errMsg(delError) ?? "error");
  if (players.length) {
    const { error } = await supabase
      .from("interclub_team_player")
      .insert(players.map((player_id, i) => ({ team_id: team, player_id, sort: i })));
    if (error) done(back, errMsg(error) ?? "error");
  }
  const captain = str(fd, "captain_player_id");
  await supabase.from("interclub_team").update({ captain_player_id: captain && players.includes(captain) ? captain : null }).eq("id", team);
  done(back, "saved");
}

export async function importTabtTeams(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/club/${club}/interclub?tab=teams`);
  const { data, error } = await supabase.rpc("interclub_tabt_teams", { p_club: club });
  if (error) done(back, errMsg(error) ?? "error");
  const season = str(fd, "season_id") || null;
  const { data: existing } = await supabase.from("interclub_team").select("name, season_id").eq("club_id", club);
  const have = new Set(((existing ?? []) as { name: string; season_id: string | null }[]).filter((t) => t.season_id === season).map((t) => t.name.toLowerCase()));
  const rows = ((data ?? []) as { name: string; division: string | null }[])
    .filter((t) => !have.has(t.name.toLowerCase()))
    .map((t, i) => ({ club_id: club, name: t.name, division: t.division, season_id: season, sort: i }));
  if (!rows.length) done(back, "nothingCopied");
  const { error: insError } = await supabase.from("interclub_team").insert(rows);
  done(back, errMsg(insError) ?? "saved");
}

export async function saveLineup(fd: FormData) {
  const { supabase } = await client();
  const event = str(fd, "event_id");
  const back = backTo(fd, "/club");
  const players = fd
    .getAll("pos")
    .map(String)
    .filter((p) => /^[0-9a-f-]{36}$/.test(p));
  const { error } = await supabase.rpc("set_interclub_lineup", { p_event: event, p_players: players, p_note: str(fd, "note") || null });
  if (error) done(back, errMsg(error) ?? "error");
  if (str(fd, "publish") === "1") {
    const { error: pubError } = await supabase.rpc("publish_interclub_lineup", { p_event: event });
    done(back, errMsg(pubError) ?? "lineupPublished");
  }
  done(back, "saved");
}

// Publish every full, unpublished lineup of the week at once (MyXNet "mail all").
export async function publishWeek(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const events = fd
    .getAll("event_id")
    .map(String)
    .filter((e) => /^[0-9a-f-]{36}$/.test(e));
  for (const event of events) {
    const { error } = await supabase.rpc("publish_interclub_lineup", { p_event: event });
    if (error) done(back, errMsg(error) ?? "error");
  }
  done(back, "lineupPublished");
}

export async function answerLineup(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club/lineups");
  const { error } = await supabase.rpc("answer_interclub_lineup", {
    p_event: str(fd, "event_id"),
    p_player: str(fd, "player_id"),
    p_status: str(fd, "status") === "no" ? "no" : "yes",
  });
  done(back, errMsg(error) ?? "saved");
}

// Recurring weekday rule: the checked days the player can never play.
export async function saveWeekdays(fd: FormData) {
  const { supabase } = await client();
  const player = str(fd, "player_id");
  const back = backTo(fd, "/club/lineups");
  const days = fd
    .getAll("weekday")
    .map((d) => Number(d))
    .filter((d) => d >= 1 && d <= 7);
  const { error: delError } = await supabase.from("player_weekday_rule").delete().eq("player_id", player);
  if (delError) done(back, errMsg(delError) ?? "error");
  if (days.length) {
    const note = str(fd, "note") || null;
    const { error } = await supabase.from("player_weekday_rule").insert(days.map((weekday) => ({ player_id: player, weekday, note })));
    if (error) done(back, errMsg(error) ?? "error");
  }
  done(back, "saved");
}

// --- Fees ------------------------------------------------------------------------

export async function addFeePlan(fd: FormData) {
  const { supabase } = await client();
  const club = str(fd, "club_id");
  const back = backTo(fd, `/org/club/${club}/finance?tab=fees`);
  const amount = cents(fd, "amount");
  const name = str(fd, "name");
  const season = str(fd, "season");
  if (!name || !season || !Number.isFinite(amount) || amount < 0) done(back, "missing");
  const { error } = await supabase
    .from("fee_plan")
    .insert({ club_id: club, name, season, amount_cents: amount, due_date: str(fd, "due_date") || null });
  done(back, errMsg(error) ?? "saved");
}

export async function addFees(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const players = fd.getAll("player").map(String);
  if (!players.length) done(back, "missing");
  const { error } = await supabase.rpc("add_member_fees", { p_plan: str(fd, "plan_id"), p_players: players });
  done(back, errMsg(error) ?? "saved");
}

export async function setFeePaid(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const paid = str(fd, "paid") === "1";
  const { data: fee, error } = await supabase
    .from("member_fee")
    .update({ paid_at: paid ? brusselsToday() : null })
    .eq("id", str(fd, "id"))
    .select("club_id, amount_cents, reference")
    .maybeSingle();
  if (error) done(back, errMsg(error) ?? "error");
  // Book the payment in the journal under "Lidgelden" when asked.
  if (paid && fee && str(fd, "book") === "1" && fee.amount_cents > 0) {
    const { data: cat } = await supabase
      .from("fin_category")
      .select("id")
      .eq("org_type", "club")
      .eq("org_id", fee.club_id)
      .eq("kind", "income")
      .ilike("name", "lidgeld%")
      .maybeSingle();
    await supabase.from("fin_entry").insert({
      org_type: "club",
      org_id: fee.club_id,
      entry_date: brusselsToday(),
      description: `Lidgeld ${str(fd, "player")} ${fee.reference}`.slice(0, 300),
      kind: "income",
      amount_cents: fee.amount_cents,
      category_id: cat?.id ?? null,
      account: "bank",
    });
  }
  done(back, "saved");
}

export async function deleteFee(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("member_fee").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// --- Bookkeeping -----------------------------------------------------------------

export async function addEntry(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/finance?tab=journal`);
  const amount = cents(fd, "amount");
  const description = str(fd, "description");
  const date = str(fd, "entry_date");
  const kind = str(fd, "kind") === "expense" ? "expense" : "income";
  if (!description || !date || !Number.isFinite(amount) || amount <= 0) done(back, "missing");
  const { error } = await supabase.from("fin_entry").insert({
    ...o,
    entry_date: date,
    description,
    kind,
    amount_cents: amount,
    category_id: str(fd, "category_id") || null,
    account: str(fd, "account") === "cash" ? "cash" : "bank",
    volunteer_event_id: str(fd, "volunteer_event_id") || null,
    document_url: url(fd, "document_url"),
  });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteEntry(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("fin_entry").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function defaultCategories(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/finance?tab=budget`);
  const { error } = await supabase.rpc("fin_default_categories", { p_type: o.org_type, p_org: o.org_id });
  done(back, errMsg(error) ?? "saved");
}

export async function addCategory(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/finance?tab=budget`);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const { error } = await supabase
    .from("fin_category")
    .insert({ ...o, name, kind: str(fd, "kind") === "expense" ? "expense" : "income", sort: 50 });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteCategory(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("fin_category").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// Budget: one amount per category for the book year (fields budget:<category>).
export async function saveBudget(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const year = Number(str(fd, "year"));
  if (!Number.isInteger(year)) done(back, "missing");
  const rows: { category_id: string; year: number; amount_cents: number }[] = [];
  const empty: string[] = [];
  for (const [key, value] of fd.entries()) {
    const m = key.match(/^budget:([0-9a-f-]{36})$/);
    if (!m) continue;
    const v = String(value).trim();
    if (!v) {
      empty.push(m[1]);
      continue;
    }
    const n = Math.round(Number(v.replace(/\s/g, "").replace(",", ".")) * 100);
    if (Number.isFinite(n) && n >= 0) rows.push({ category_id: m[1], year, amount_cents: n });
  }
  if (rows.length) {
    const { error } = await supabase.from("fin_budget").upsert(rows, { onConflict: "category_id,year" });
    if (error) done(back, errMsg(error) ?? "error");
  }
  if (empty.length) await supabase.from("fin_budget").delete().eq("year", year).in("category_id", empty);
  done(back, "saved");
}

export async function saveFinSetting(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/finance?tab=budget`);
  const bank = cents(fd, "opening_bank");
  const cash = cents(fd, "opening_cash");
  const month = Number(str(fd, "year_start_month"));
  const { error } = await supabase.from("fin_setting").upsert({
    ...o,
    year_start_month: month >= 1 && month <= 12 ? month : 7,
    opening_bank_cents: Number.isFinite(bank) ? bank : 0,
    opening_cash_cents: Number.isFinite(cash) ? cash : 0,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function submitClaim(fd: FormData) {
  const { supabase, userId } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/finance?tab=claims`);
  const amount = cents(fd, "amount");
  const description = str(fd, "description");
  if (!description || !Number.isFinite(amount) || amount <= 0) done(back, "missing");
  const { error } = await supabase.from("expense_claim").insert({
    ...o,
    user_id: userId,
    claim_date: str(fd, "claim_date") || brusselsToday(),
    description,
    amount_cents: amount,
    iban: str(fd, "iban").toUpperCase() || null,
    document_url: url(fd, "document_url"),
  });
  done(back, errMsg(error) ?? "claimSent");
}

export async function decideClaim(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const status = str(fd, "status");
  const { error } = await supabase.rpc("decide_expense_claim", {
    p_claim: str(fd, "id"),
    p_status: ["approved", "rejected", "paid"].includes(status) ? status : "approved",
    p_category: str(fd, "category_id") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteClaim(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("expense_claim").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// --- Board -----------------------------------------------------------------------

export async function createMeeting(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/board?tab=meetings`);
  const title = str(fd, "title");
  const date = str(fd, "meeting_date");
  if (!title || !date) done(back, "missing");
  const { data, error } = await supabase
    .from("board_meeting")
    .insert({
      ...o,
      title,
      meeting_date: date,
      start_time: str(fd, "start_time") || null,
      location: str(fd, "location") || null,
      kind: ["board", "general_assembly", "other"].includes(str(fd, "kind")) ? str(fd, "kind") : "board",
    })
    .select("id")
    .single();
  if (error || !data) done(back, errMsg(error) ?? "error");
  // Open actions are put on the new agenda as the first item.
  await supabase.from("board_agenda_item").insert([
    { meeting_id: data.id, sort: 1, title: "Goedkeuring verslag vorige vergadering" },
    { meeting_id: data.id, sort: 2, title: "Opvolging actielijst" },
  ]);
  redirect(`/org/${o.org_type}/${o.org_id}/board/${data.id}?msg=saved`);
}

export async function saveMeeting(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "meeting_id");
  const back = backTo(fd, "/club");
  const title = str(fd, "title");
  const date = str(fd, "meeting_date");
  if (!title || !date) done(back, "missing");
  const { error } = await supabase
    .from("board_meeting")
    .update({
      title,
      meeting_date: date,
      start_time: str(fd, "start_time") || null,
      location: str(fd, "location") || null,
      notes: str(fd, "notes") || null,
      minutes_approved: str(fd, "minutes_approved") === "on",
    })
    .eq("id", id);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteMeeting(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const { error } = await supabase.from("board_meeting").delete().eq("id", str(fd, "meeting_id"));
  done(`/org/${o.org_type}/${o.org_id}/board?tab=meetings`, errMsg(error) ?? "removed");
}

export async function addAgendaItem(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "meeting_id");
  const back = backTo(fd, "/club");
  const title = str(fd, "title");
  if (!title) done(back, "missing");
  const { count } = await supabase.from("board_agenda_item").select("id", { count: "exact", head: true }).eq("meeting_id", id);
  const { error } = await supabase
    .from("board_agenda_item")
    .insert({ meeting_id: id, title, presenter: str(fd, "presenter") || null, sort: (count ?? 0) + 1 });
  done(back, errMsg(error) ?? "saved");
}

export async function saveDecision(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("board_agenda_item").update({ decision: str(fd, "decision") || null }).eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function deleteAgendaItem(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("board_agenda_item").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function saveAttendance(fd: FormData) {
  const { supabase } = await client();
  const id = str(fd, "meeting_id");
  const back = backTo(fd, "/club");
  const rows: { meeting_id: string; user_id: string; status: string }[] = [];
  for (const [key, value] of fd.entries()) {
    const m = key.match(/^att:([0-9a-f-]{36})$/);
    if (m && ["present", "excused", "absent"].includes(String(value))) rows.push({ meeting_id: id, user_id: m[1], status: String(value) });
  }
  if (rows.length) {
    const { error } = await supabase.from("board_attendance").upsert(rows, { onConflict: "meeting_id,user_id" });
    if (error) done(back, errMsg(error) ?? "error");
  }
  done(back, "saved");
}

export async function inviteMeeting(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("invite_board_meeting", { p_meeting: str(fd, "meeting_id") });
  done(back, errMsg(error) ?? "volunteerCallSent");
}

export async function addAction(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/board?tab=actions`);
  const title = str(fd, "title");
  if (!title) done(back, "missing");
  const { error } = await supabase.from("board_action").insert({
    ...o,
    title,
    owner: str(fd, "owner") || null,
    due_date: str(fd, "due_date") || null,
    meeting_id: str(fd, "meeting_id") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function setActionStatus(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const status = str(fd, "status");
  if (!["open", "busy", "done"].includes(status)) done(back, "error");
  const { error } = await supabase.from("board_action").update({ status }).eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function deleteAction(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("board_action").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function addCalendarItem(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/board?tab=calendar`);
  const title = str(fd, "title");
  const month = Number(str(fd, "month"));
  if (!title || !(month >= 1 && month <= 12)) done(back, "missing");
  const { error } = await supabase.from("board_calendar_item").insert({ ...o, title, month, owner: str(fd, "owner") || null, sort: 50 });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteCalendarItem(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("board_calendar_item").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

export async function addDocument(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/board?tab=documents`);
  const title = str(fd, "title");
  let link = url(fd, "url");
  let storagePath: string | null = null;
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    if (o.org_type === "club") done(back, "notAllowed");
    if (file.size > 20 * 1024 * 1024 || !/\.(pdf|docx?|xlsx?)$/i.test(file.name)) done(back, "badFile");
    const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
    storagePath = `${o.org_type}/${o.org_id}/${Date.now()}-${safe}`;
    const { error: upError } = await supabase.storage.from("regulations").upload(storagePath, file, { contentType: file.type || undefined });
    if (upError) done(back, "notAllowed");
    link = null;
  }
  if (!title || (!link && !storagePath)) done(back, "missing");
  const visibility = str(fd, "visibility");
  const { error } = await supabase.from("board_document").insert({
    ...o,
    title,
    url: link,
    storage_path: storagePath,
    category: ["regulation", "statutes", "minutes", "policy", "form", "other"].includes(str(fd, "category")) ? str(fd, "category") : "other",
    visibility: ["board", "members", "everyone"].includes(visibility) && !(visibility === "everyone" && o.org_type === "club") ? visibility : "board",
  });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteDocument(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { data } = await supabase.from("board_document").select("storage_path").eq("id", str(fd, "id")).maybeSingle();
  const { error } = await supabase.from("board_document").delete().eq("id", str(fd, "id"));
  if (!error && data?.storage_path) await supabase.storage.from("regulations").remove([data.storage_path]);
  done(back, errMsg(error) ?? "removed");
}

export async function assignOrgFunction(fd: FormData) {
  const { supabase } = await client();
  const o = org(fd);
  const back = backTo(fd, `/org/${o.org_type}/${o.org_id}/board?tab=functions`);
  const email = str(fd, "email");
  if (!email) done(back, "missing");
  const { error } = await supabase.rpc("assign_org_function", {
    p_type: o.org_type,
    p_org: o.org_id,
    p_email: email,
    p_function: str(fd, "function"),
  });
  done(back, errMsg(error) ?? "saved");
}

export async function removeOrgFunction(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("org_function").delete().eq("id", str(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}

// --- Competition package: drives, weekly digest, wishes for next season --------------------

function uuid(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^[0-9a-f-]{36}$/.test(v) ? v : null;
}

export async function addDrive(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club/lineups");
  const km = Number(str(fd, "km").replace(",", "."));
  if (!uuid(fd, "event_id") || !Number.isFinite(km) || km < 0) done(back, "missing");
  const { error } = await supabase.rpc("add_interclub_drive", {
    p_event: uuid(fd, "event_id"),
    p_player: uuid(fd, "player_id"),
    p_driver: str(fd, "driver") || null,
    p_km: km,
    p_note: str(fd, "note") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function decideDrive(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const decision = str(fd, "decision");
  if (!["confirm", "reject", "reopen", "delete"].includes(decision)) done(back, "missing");
  const { error } = await supabase.rpc("decide_interclub_drive", { p_drive: uuid(fd, "id"), p_decision: decision });
  done(back, errMsg(error) ?? "saved");
}

export async function sendDigest(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("send_interclub_digest", {
    p_club: uuid(fd, "club_id"),
    p_from: str(fd, "from"),
    p_to: str(fd, "to"),
  });
  done(back, errMsg(error) ?? "digestSent");
}

export async function saveInterclubSetting(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, "/club");
  const rate = Math.round(Number(str(fd, "km_rate").replace(",", ".")) * 100);
  const { error } = await supabase.from("interclub_setting").upsert({
    club_id: club,
    km_rate_cents: Number.isFinite(rate) ? Math.max(0, Math.min(500, rate)) : 25,
    prefs_open: fd.get("prefs_open") === "on",
    prefs_season: str(fd, "prefs_season") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

export async function savePreference(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club/lineups");
  const wants = str(fd, "wants");
  const perMonth = str(fd, "per_month");
  const { error } = await supabase.rpc("save_interclub_preference", {
    p_player: uuid(fd, "player_id"),
    p_wants: ["yes", "maybe", "no"].includes(wants) ? wants : "yes",
    p_team: str(fd, "team_wish") || null,
    p_per_month: perMonth ? Math.max(0, Math.min(8, Number(perMonth) || 0)) : null,
    p_veterans: fd.get("veterans") === "on",
    p_note: str(fd, "note") || null,
  });
  done(back, errMsg(error) ?? "saved");
}

// --- Members package: playtimes, sign-up and waiting list, tags, mail campaigns -----------

function time(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^\d{2}:\d{2}$/.test(v) ? v : null;
}

export async function savePlaytime(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/playtimes`);
  const weekday = Number(str(fd, "weekday"));
  const start = time(fd, "start_time");
  const end = time(fd, "end_time");
  if (!str(fd, "name") || !start || !end || !(weekday >= 1 && weekday <= 7)) done(back, "missing");
  const row = {
    club_id: club,
    name: str(fd, "name"),
    weekday,
    start_time: start,
    end_time: end,
    location: str(fd, "location") || null,
    capacity: Number(str(fd, "capacity")) || null,
    responsible_id: uuid(fd, "responsible_id"),
    active: fd.get("active") !== "off",
  };
  const id = uuid(fd, "id");
  const { error } = id ? await supabase.from("club_playtime").update(row).eq("id", id) : await supabase.from("club_playtime").insert(row);
  done(back, errMsg(error) ?? "saved");
}

export async function deletePlaytime(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("club_playtime").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function playtimeSignUp(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("playtime_sign_up", {
    p_playtime: uuid(fd, "playtime_id"),
    p_date: str(fd, "date"),
    p_player: uuid(fd, "player_id"),
    p_on: str(fd, "on") === "1",
  });
  done(back, error?.code === "23P01" ? "volunteerFull" : (errMsg(error) ?? "saved"));
}

export async function playtimePresent(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const players = fd.getAll("present").map(String).filter((p) => /^[0-9a-f-]{36}$/.test(p));
  const { error } = await supabase.rpc("playtime_mark_present", { p_playtime: uuid(fd, "playtime_id"), p_date: str(fd, "date"), p_players: players });
  done(back, errMsg(error) ?? "saved");
}

export async function saveSignupSettings(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/applications`);
  const { error } = await supabase
    .from("club_signup")
    .upsert({ club_id: club, open: fd.get("open") === "on", intro: str(fd, "intro") || null }, { onConflict: "club_id" });
  done(back, errMsg(error) ?? "saved");
}

export async function setApplicationStatus(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const status = str(fd, "status");
  if (status === "delete") {
    const { error } = await supabase.from("member_application").delete().eq("id", uuid(fd, "id"));
    done(back, errMsg(error) ?? "saved");
  }
  if (!["new", "waitlist", "invited", "accepted", "rejected"].includes(status)) done(back, "missing");
  const { error } = await supabase
    .from("member_application")
    .update({ status, staff_note: str(fd, "staff_note") || null, updated_at: new Date().toISOString() })
    .eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function saveTag(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/tags`);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const { error } = await supabase.from("club_tag").insert({ club_id: club, name });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteTag(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("club_tag").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// Replace the players of one tag with the ticked ones.
export async function setTagPlayers(fd: FormData) {
  const { supabase } = await client();
  const tag = uuid(fd, "tag_id");
  const back = backTo(fd, "/club");
  const players = fd.getAll("player").map(String).filter((p) => /^[0-9a-f-]{36}$/.test(p));
  const { error: delError } = await supabase.from("player_tag").delete().eq("tag_id", tag);
  if (delError) done(back, errMsg(delError) ?? "error");
  if (players.length) {
    const { error } = await supabase.from("player_tag").insert(players.map((p) => ({ tag_id: tag, player_id: p })));
    if (error) done(back, errMsg(error) ?? "error");
  }
  done(back, "saved");
}

export async function saveMailing(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/mailings`);
  const subject = str(fd, "subject");
  const body = str(fd, "body");
  if (!subject || !body) done(back, "missing");
  const { data, error } = await supabase
    .from("club_mailing")
    .insert({
      club_id: club,
      subject,
      body,
      tag_ids: fd.getAll("tag").map(String).filter((p) => /^[0-9a-f-]{36}$/.test(p)),
      with_parents: fd.get("with_parents") === "on",
    })
    .select("id")
    .single();
  if (error || !data) done(back, errMsg(error) ?? "error");
  if (str(fd, "send") === "1") {
    const { error: sendError } = await supabase.rpc("send_club_mailing", { p_mailing: data.id });
    done(back, errMsg(sendError) ?? "mailingSent");
  }
  done(back, "saved");
}

export async function sendMailing(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.rpc("send_club_mailing", { p_mailing: uuid(fd, "id") });
  done(back, errMsg(error) ?? "mailingSent");
}

export async function deleteMailing(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { error } = await supabase.from("club_mailing").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// Charge a fee plan to every active player with a tag.
export async function addFeesByTag(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { data: links, error: tagError } = await supabase.from("player_tag").select("player_id").eq("tag_id", uuid(fd, "tag_id"));
  if (tagError) done(back, errMsg(tagError) ?? "error");
  const players = (links ?? []).map((l) => l.player_id as string);
  if (!players.length) done(back, "missing");
  const { error } = await supabase.rpc("add_member_fees", { p_plan: str(fd, "plan_id"), p_players: players });
  done(back, errMsg(error) ?? "saved");
}
