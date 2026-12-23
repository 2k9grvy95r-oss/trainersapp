// Test data for the screen tests, on a local Supabase stack (supabase start).
// Uses the service role, so it bypasses the access rules. Never run against production.
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !/127\.0\.0\.1|localhost/.test(url)) {
  throw new Error("seed.mjs only runs against a local Supabase (SUPABASE_URL on localhost).");
}
const db = createClient(url, key, { auth: { persistSession: false } });
export const PASSWORD = "Test-wachtwoord-123";

async function user(email, fullName) {
  const { data, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error && !/already/.test(error.message)) throw error;
  const id = data?.user?.id ?? (await db.from("profile").select("id").eq("email", email).single()).data.id;
  await db.from("profile").update({ full_name: fullName }).eq("id", id);
  return id;
}
const must = ({ data, error }) => {
  if (error) throw error;
  return data;
};

const admin = await user("admin@e2e.test", "Admin Test");
const trainer = await user("trainer@e2e.test", "Tina Trainer");
must(await db.from("profile").update({ is_admin: true }).eq("id", admin).select());
// Notifications are delivered by this local app, not by the live one.
await db.from("app_setting").update({ value: process.env.E2E_SITE_URL ?? "http://localhost:3100" }).eq("key", "site_url");

const province = must(await db.from("province").select("id").eq("code", "LIM").single());
const season = must(await db.from("season").select("id").eq("is_current", true).single());
let club = (await db.from("club").select("id").eq("name", "TTC E2E").maybeSingle()).data;
if (!club) club = must(await db.from("club").insert({ name: "TTC E2E", province_id: province.id }).select("id").single());
const hasRole = (await db.from("role_assignment").select("user_id").eq("user_id", trainer).eq("club_id", club.id)).data?.length;
if (!hasRole) must(await db.from("role_assignment").insert({ user_id: trainer, role: "head_trainer", club_id: club.id }).select());
// A tournament leader of the club, for the tournament program.
const leader = await user("tornooi@e2e.test", "Tom Tornooi");
const leaderRole = (await db.from("role_assignment").select("user_id").eq("user_id", leader).eq("club_id", club.id)).data?.length;
if (!leaderRole) must(await db.from("role_assignment").insert({ user_id: leader, role: "tournament_leader", club_id: club.id }).select());

let group = (await db.from("training_group").select("id").eq("name", "Jeugd A").eq("club_id", club.id).maybeSingle()).data;
if (!group) group = must(await db.from("training_group").insert({ name: "Jeugd A", kind: "youth", club_id: club.id, season_id: season.id }).select("id").single());
await db.from("group_trainer").upsert([{ group_id: group.id, user_id: trainer }], { ignoreDuplicates: true });

const names = [["Lien", "Peeters", "2012-03-01"], ["Arne", "Janssens", "2011-07-15"], ["Mila", "Maes", "2013-11-30"], ["Tom", "Claes", "2010-01-20"]];
for (const [first, last, birth] of names) {
  let p = (await db.from("player").select("id").eq("first_name", first).eq("last_name", last).maybeSingle()).data;
  if (!p) p = must(await db.from("player").insert({ first_name: first, last_name: last, birth_date: birth, club_id: club.id, ranking: "E2" }).select("id").single());
  await db.from("group_member").upsert([{ group_id: group.id, player_id: p.id }], { ignoreDuplicates: true });
}
// An adult player with an account, not in a group: for the Agenda screen.
const player = await user("speler@e2e.test", "Pol Speler");
const pol = (await db.from("player").select("id").eq("user_id", player).maybeSingle()).data;
if (!pol) must(await db.from("player").insert({ first_name: "Pol", last_name: "Speler", birth_date: "1990-05-05", club_id: club.id, ranking: "E4", user_id: player }).select());
// Pol's own group, with a training tomorrow and one given yesterday: agenda, self-evaluation, lifts.
{
  const polId = must(await db.from("player").select("id").eq("user_id", player).single()).id;
  let b = (await db.from("training_group").select("id").eq("name", "Volwassenen B").eq("club_id", club.id).maybeSingle()).data;
  if (!b) b = must(await db.from("training_group").insert({ name: "Volwassenen B", kind: "recreational", club_id: club.id, season_id: season.id }).select("id").single());
  await db.from("group_member").upsert([{ group_id: b.id, player_id: polId, valid_from: "2026-01-01" }], { ignoreDuplicates: true });
  await db.from("group_trainer").upsert([{ group_id: b.id, user_id: trainer }], { ignoreDuplicates: true });
  await db.from("training").delete().eq("group_id", b.id);
  const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  const own = must(await db.from("training").insert([
    { group_id: b.id, trainer_id: trainer, created_by: trainer, date: day(1), start_time: "20:00", status: "planned" },
    { group_id: b.id, trainer_id: trainer, created_by: trainer, date: day(-1), start_time: "20:00", status: "given" },
  ]).select("id"));
  // Exercise card 3 in the first block, for the animation on the training screen.
  const card = (await db.from("exercise").select("id").eq("number", 3).is("variant", null).limit(1)).data?.[0];
  for (const { id } of own) {
    const [block] = must(await db.from("training_block").insert([
      { training_id: id, position: 1, name: "Techniek", start_min: 0, end_min: 30 },
      { training_id: id, position: 2, name: "Wedstrijd", start_min: 30, end_min: 60 },
    ]).select("id, position").order("position"));
    if (card) must(await db.from("training_exercise").insert({ block_id: block.id, exercise_id: card.id, position: 1 }).select());
  }
}
// A school holiday two weeks from now, for the series test.
{
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await db.from("holiday").delete().eq("name_nl", "E2E vakantie");
  must(await db.from("holiday").insert({ kind: "school", community: "all", starts_on: day(14), ends_on: day(20), name_nl: "E2E vakantie", manual: true }).select());
}
// One planned training, so tests that open a training do not depend on test order.
const hasTraining = (await db.from("training").select("id").eq("group_id", group.id).limit(1)).data?.length;
if (!hasTraining) {
  const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const [training] = must(await db.from("training").insert({ group_id: group.id, trainer_id: trainer, created_by: trainer, date, duration_min: 90 }).select("id"));
  must(await db.from("training_block").insert([
    { training_id: training.id, position: 1, name: "Opwarming", start_min: 0, end_min: 15 },
    { training_id: training.id, position: 2, name: "Techniek", start_min: 15, end_min: 60 },
    { training_id: training.id, position: 3, name: "Wedstrijd", start_min: 60, end_min: 90 },
  ]).select());
}
// A tournament read in from VTTL, whose start times are pasted from the VTTL site.
if (!must(await db.from("tournament").select("id").eq("name", "E2E VTTL-tornooi")).length) {
  const vttl = must(await db.from("tournament").insert({ org_type: "club", org_id: club.id, club_id: club.id, tabt_id: 7027, name: "E2E VTTL-tornooi", date_from: "2027-03-20", date_to: "2027-03-21" }).select("id").single());
  must(await db.from("tournament_series").insert(["NG", "B", "B Special"].map((name, sort) => ({
    tournament_id: vttl.id, tabt_id: 90001 + sort, name, sort, start_time: "2027-03-20T08:00:00Z" }))).select());
}

// One tournament day with a game, for the match reports.
const hasEvent = (await db.from("event").select("id").eq("club_id", club.id).eq("name", "E2E Tornooi").limit(1)).data?.length;
if (!hasEvent) {
  const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const lien = must(await db.from("player").select("id").eq("first_name", "Lien").eq("last_name", "Peeters").single());
  const event = must(await db.from("event").insert({ club_id: club.id, kind: "tournament", name: "E2E Tornooi", date, created_by: trainer }).select("id").single());
  must(await db.from("event_player").insert({ event_id: event.id, player_id: lien.id }).select());
  must(await db.from("match").insert({ event_id: event.id, player_id: lien.id, opponent_name: "Tegenstander", sets: ["11-8", "9-11", "11-6", "11-4"], won: true }).select());
}
// An interclub week with one published lineup and one draft, in its own club, for the printed lineups.
{
  const leaderId = await user("interclub@e2e.test", "Ines Interclub");
  let ic = (await db.from("club").select("id").eq("name", "TTC Interclub").maybeSingle()).data;
  if (!ic) ic = must(await db.from("club").insert({ name: "TTC Interclub", province_id: province.id }).select("id").single());
  await db.from("club_function").delete().eq("club_id", ic.id);
  must(await db.from("club_function").insert({ club_id: ic.id, user_id: leaderId, function: "interclub_manager" }).select());
  const now = new Date();
  const seasonYear = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1; // starts in July
  const ids = [];
  for (const [i, first] of ["Wout", "Fien", "Seppe", "Nina"].entries()) {
    const last = "Interclub";
    let p = (await db.from("player").select("id").eq("first_name", first).eq("last_name", last).maybeSingle()).data;
    if (!p) p = must(await db.from("player").insert({ first_name: first, last_name: last, birth_date: "1990-01-01", club_id: ic.id, ranking: `C${i * 2}`, member_number: `99000${i}` }).select("id").single());
    ids.push(p.id);
  }
  must(await db.from("interclub_preference").upsert({ player_id: ids[0], season: `${seasonYear + 1}-${seasonYear + 2}`, wants: "yes" }).select());
  const date = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  await db.from("event").delete().eq("club_id", ic.id);
  // Next week: two matches without a lineup, for the drag-and-drop board. Team D has fixed players.
  await db.from("interclub_team").delete().eq("club_id", ic.id);
  const nextWeek = new Date(new Date(`${date}T12:00:00Z`).getTime() + 7 * 86400000).toISOString().slice(0, 10);
  for (const team of ["D", "E"]) {
    must(await db.from("event").insert({ club_id: ic.id, kind: "interclub", name: `TTC Interclub ${team} - Bezoekers ${team}`, date: nextWeek, start_time: "20:00", is_home: true, home_team: `TTC Interclub ${team}`, away_team: `Bezoekers ${team}` }).select());
    const row = must(await db.from("interclub_team").insert({ club_id: ic.id, name: `TTC Interclub ${team}`, size: 3, season_id: season.id }).select("id").single());
    if (team === "D") must(await db.from("interclub_team_player").insert([ids[2], ids[3]].map((player_id, i) => ({ team_id: row.id, player_id, sort: i }))).select());
  }
  await db.from("absence").delete().eq("player_id", ids[1]);
  must(await db.from("absence").insert({ player_id: ids[1], from_date: nextWeek, to_date: nextWeek, reason: "other" }).select());
  must(await db.from("event").insert({ club_id: ic.id, kind: "interclub", name: "Thuisploeg C - TTC Interclub C", date: new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10), is_home: false, home_team: "Thuisploeg C", away_team: "TTC Interclub C" }).select());
  // Week 3 of the veterans, with the index of each player on the strength list: teams A and B, 3 players each.
  for (const [i, veterans] of [1, 2, 4, 6].entries()) must(await db.from("player").update({ list_index: { veterans } }).eq("id", ids[i]).select());
  const later = new Date(new Date(`${date}T12:00:00Z`).getTime() + 15 * 86400000).toISOString().slice(0, 10);
  for (const team of ["A", "B"]) {
    must(await db.from("event").insert({ club_id: ic.id, kind: "interclub", name: `TTC Interclub ${team} - Veteranen ${team}`, date: later, start_time: "20:00", is_home: true, home_team: `TTC Interclub ${team}`, away_team: `Veteranen ${team}`, week_name: "03", division: "Afdeling 1 - Prov. Test - Veteranen" }).select());
  }
  for (const team of ["A", "B"]) {
    const e = must(await db.from("event").insert({ club_id: ic.id, kind: "interclub", name: `TTC Interclub ${team} - Bezoekers ${team}`, date, start_time: "19:30", is_home: true, home_team: `TTC Interclub ${team}`, away_team: `Bezoekers ${team}` }).select("id").single());
    const lineup = team === "A" ? ids : ids.slice(0, 2);
    must(await db.from("interclub_lineup").insert(lineup.map((player_id, i) => ({ event_id: e.id, player_id, position: i + 1, status: i ? "pending" : "yes" }))).select());
    must(await db.from("interclub_lineup_state").insert({ event_id: e.id, published_at: team === "A" ? new Date().toISOString() : null, note: `Samenkomst ploeg ${team}` }).select());
  }
}
// Club numbers for the regional report (normally computed every night).
await db.rpc("refresh_club_stats");
console.log("Seed klaar:", { club: club.id, group: group.id });
// Standings and ELO points normally come from the nightly TabT import.
{
  const polId = must(await db.from("player").select("id").eq("user_id", player).single()).id;
  const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  must(await db.from("player_points").upsert([[-90, 1012], [-60, 1034], [-30, 1021], [-1, 1058]].map(([n, points]) => ({ player_id: polId, measured_on: day(n), points }))).select());
  if (!(await db.from("event").select("id").eq("club_id", club.id).eq("tabt_division_id", 99001)).data?.length) {
    must(await db.from("event").insert({ club_id: club.id, kind: "interclub", name: "E2E A - Genk B", date: day(-7), created_by: trainer, is_home: true, home_team: "E2E A", away_team: "Genk B", tabt_division_id: 99001 }).select());
  }
  const line = (pos, team, won, draw, lost) => ({ pos, team, club: null, played: won + draw + lost, won, draw, lost, points: won * 2 + draw + won + draw + lost });
  must(await db.from("division_standing").upsert({ division_id: 99001, season: 27, name: "Afdeling 2A - Prov. Limburg - Heren", rows: [line(1, "Genk B", 8, 1, 1), line(2, "E2E A", 7, 1, 2), line(3, "Hasselt C", 4, 2, 4)] }).select());
}
// The club's board: Greet manages the club and is its secretary; one application, one camp with Pol, one meeting.
{
  const greet = await user("bestuur@e2e.test", "Greet Bestuur");
  if (!(await db.from("role_assignment").select("user_id").eq("user_id", greet).eq("club_id", club.id)).data?.length) {
    must(await db.from("role_assignment").insert({ user_id: greet, role: "club_manager", club_id: club.id }).select());
  }
  await db.from("club_function").upsert([{ club_id: club.id, user_id: greet, function: "secretary" }], { ignoreDuplicates: true });
  await db.from("member_application").delete().eq("club_id", club.id);
  await db.from("player").delete().eq("club_id", club.id).eq("last_name", "Aanmelder");
  must(await db.from("member_application").insert({ club_id: club.id, first_name: "Nora", last_name: "Aanmelder", birth_year: 2015, email: "ouder.nora@e2e.test" }).select());
  const polId = must(await db.from("player").select("id").eq("user_id", player).single()).id;
  const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  await db.from("camp").delete().eq("org_id", club.id).eq("title", "E2E stage");
  const camp = must(await db.from("camp").insert({ org_kind: "club", org_id: club.id, title: "E2E stage", starts_on: day(30), ends_on: day(32), price_cents: 5000, created_by: greet }).select("id").single());
  must(await db.from("camp_participant").insert({ camp_id: camp.id, player_id: polId, status: "registered" }).select());
  await db.from("board_action").delete().eq("org_id", club.id);
  await db.from("board_meeting").delete().eq("org_id", club.id);
  const meeting = must(await db.from("board_meeting").insert({ org_type: "club", org_id: club.id, title: "E2E vergadering", meeting_date: day(-1) }).select("id").single());
  must(await db.from("board_agenda_item").insert({ meeting_id: meeting.id, sort: 1, title: "Zaalhuur", decision: "We huren de zaal een jaar langer." }).select());
}
