"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { readVisibility } from "@/lib/visibility";
import { saveStaffNote } from "@/lib/evaluate";
import { EVENT_KINDS as KINDS, MATCH_ASPECTS, MATCH_RATING_ASPECTS } from "@/lib/matches";
import { OUTCOMES, STROKES, type TagPoint } from "@/lib/tags";

// Interclub and tournament days, the selected players, their matches and the coach's
// ratings. The database rules decide who may (club manager, club coach, event coach).

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function to(path: string, msg: string, anchor = ""): never {
  revalidatePath(path);
  redirect(`${path}?msg=${msg}${anchor}`);
}

// "11-8 9-11 11-6" or "11-8, 9-11" → ["11-8","9-11","11-6"]; who won follows from the sets.
function parseSets(raw: string) {
  const sets = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d{1,2}-\d{1,2}$/.test(s));
  const won = sets.filter((s) => {
    const [a, b] = s.split("-").map(Number);
    return a > b;
  }).length;
  return { sets, wonSets: won, lostSets: sets.length - won };
}

export async function createEvent(formData: FormData) {
  const { supabase, userId } = await client();
  const kind = str(formData, "kind");
  const name = str(formData, "name");
  const date = str(formData, "date");
  const clubId = str(formData, "club_id");
  if (!name || !date || !clubId || !(KINDS as readonly string[]).includes(kind)) to("/matches/new", "missing");
  const { data, error } = await supabase
    .from("event")
    .insert({ club_id: clubId, kind, name, date, location: str(formData, "location") || null, created_by: userId })
    .select("id")
    .single();
  if (error || !data) to("/matches/new", error?.code === "42501" ? "notAllowed" : "error");
  to(`/matches/${data.id}`, "eventCreated");
}

export async function updateEvent(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const kind = str(formData, "kind");
  if (!str(formData, "name") || !str(formData, "date") || !(KINDS as readonly string[]).includes(kind)) to(`/matches/${id}`, "missing");
  const { error } = await supabase
    .from("event")
    .update({ kind, name: str(formData, "name"), date: str(formData, "date"), location: str(formData, "location") || null })
    .eq("id", id);
  to(`/matches/${id}`, error ? "error" : "saved");
}

export async function deleteEvent(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const { error } = await supabase.from("event").delete().eq("id", id);
  if (error) to(`/matches/${id}`, "error");
  to("/matches", "removed");
}

export async function setEventPlayers(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const chosen = new Set(formData.getAll("player_id").map(String));
  const { data: current } = await supabase.from("event_player").select("player_id").eq("event_id", id);
  const have = new Set((current ?? []).map((r) => r.player_id as string));
  const add = [...chosen].filter((p) => !have.has(p)).map((player_id) => ({ event_id: id, player_id }));
  const remove = [...have].filter((p) => !chosen.has(p));
  let error = null;
  if (add.length) ({ error } = await supabase.from("event_player").insert(add));
  if (!error && remove.length) ({ error } = await supabase.from("event_player").delete().eq("event_id", id).in("player_id", remove));
  to(`/matches/${id}`, error ? "error" : "saved", "#players");
}

export async function addMatch(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const playerId = str(formData, "player_id");
  if (!playerId) to(`/matches/${id}`, "missing", "#matches");
  const { sets, wonSets, lostSets } = parseSets(str(formData, "sets"));
  const result = str(formData, "result");
  const won = result === "won" ? true : result === "lost" ? false : sets.length ? wonSets > lostSets : null;
  const { data, error } = await supabase
    .from("match")
    .insert({
      event_id: id,
      player_id: playerId,
      opponent_name: str(formData, "opponent_name") || null,
      opponent_ranking: str(formData, "opponent_ranking") || null,
      sets,
      won,
    })
    .select("id")
    .single();
  if (error || !data) to(`/matches/${id}`, "error", "#matches");
  to(`/matches/${id}/m/${data.id}`, "matchAdded");
}

export async function updateMatch(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const matchId = str(formData, "match_id");
  const { sets, wonSets, lostSets } = parseSets(str(formData, "sets"));
  const result = str(formData, "result");
  const won = result === "won" ? true : result === "lost" ? false : sets.length ? wonSets > lostSets : null;
  const { error } = await supabase
    .from("match")
    .update({
      opponent_name: str(formData, "opponent_name") || null,
      opponent_ranking: str(formData, "opponent_ranking") || null,
      sets,
      won,
    })
    .eq("id", matchId);
  to(`/matches/${id}/m/${matchId}`, error ? "error" : "saved");
}

export async function deleteMatch(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const { error } = await supabase.from("match").delete().eq("id", str(formData, "match_id"));
  to(`/matches/${id}`, error ? "error" : "removed", "#matches");
}

export async function saveMatchRatings(formData: FormData) {
  const { supabase, userId } = await client();
  const id = str(formData, "event_id");
  const matchId = str(formData, "match_id");
  const rows = MATCH_RATING_ASPECTS.map((aspect) => ({
    aspect,
    stars: Number(str(formData, `stars_${aspect}`)),
    note: str(formData, `note_${aspect}`) || null,
  }));
  const keep = rows.filter((r) => Number.isInteger(r.stars) && r.stars >= 1 && r.stars <= 5);
  const drop = rows.filter((r) => !keep.includes(r)).map((r) => r.aspect);
  let error = null;
  if (keep.length)
    ({ error } = await supabase
      .from("match_rating")
      .upsert(keep.map((r) => ({ ...r, match_id: matchId, coach_id: userId, ...readVisibility(formData) })), { onConflict: "match_id,coach_id,aspect" }));
  if (!error && drop.length)
    ({ error } = await supabase.from("match_rating").delete().eq("match_id", matchId).eq("coach_id", userId).in("aspect", drop));
  if (!error && formData.get("note_internal") !== null)
    error = await saveStaffNote(supabase, userId, { match_id: matchId }, str(formData, "player_id"), str(formData, "note_internal"));
  to(`/matches/${id}/m/${matchId}`, error ? "error" : "saved", "#ratings");
}

export async function addMatchNote(formData: FormData) {
  const { supabase, userId } = await client();
  const id = str(formData, "event_id");
  const matchId = str(formData, "match_id");
  const kind = str(formData, "kind");
  const text = str(formData, "text");
  if (!text || !["good", "work_point"].includes(kind)) to(`/matches/${id}/m/${matchId}`, "missing", "#notes");
  const { error } = await supabase
    .from("match_note")
    .insert({ match_id: matchId, kind, text, exercise_id: str(formData, "exercise_id") || null, created_by: userId, ...readVisibility(formData) });
  to(`/matches/${id}/m/${matchId}`, error ? "error" : "saved", "#notes");
}

export async function saveEventReview(formData: FormData) {
  const { supabase, userId } = await client();
  const id = str(formData, "event_id");
  const playerId = str(formData, "player_id");
  const score = (k: string) => {
    const n = Number(str(formData, k));
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  };
  const { error } = await supabase.from("event_review").upsert(
    {
      event_id: id,
      player_id: playerId,
      coach_id: userId,
      ...Object.fromEntries(MATCH_ASPECTS.map((a) => [a, score(a)])),
      went_well: str(formData, "went_well") || null,
      work_points: str(formData, "work_points") || null,
      report: str(formData, "report") || null,
      updated_at: new Date().toISOString(),
      ...readVisibility(formData),
    },
    { onConflict: "event_id,player_id,coach_id" },
  );
  let noteError = null;
  if (!error && formData.get("note_internal") !== null)
    noteError = await saveStaffNote(supabase, userId, { event_id: id }, playerId, str(formData, "note_internal"));
  to(`/matches/${id}`, error || noteError ? "error" : "saved", `#review-${playerId}`);
}

export async function deleteMatchNote(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const matchId = str(formData, "match_id");
  const { error } = await supabase.from("match_note").delete().eq("id", str(formData, "note_id"));
  to(`/matches/${id}/m/${matchId}`, error ? "error" : "removed", "#notes");
}

// One tap on the event page: the overall score of a match (null removes it).
export async function saveMatchOverall(matchId: string, stars: number | null) {
  const { supabase, userId } = await client();
  const { error } =
    stars && Number.isInteger(stars) && stars >= 1 && stars <= 5
      ? await supabase
          .from("match_rating")
          .upsert(
            { match_id: matchId, coach_id: userId, aspect: "overall", stars, show_player: true, show_parents: true },
            { onConflict: "match_id,coach_id,aspect" },
          )
      : await supabase.from("match_rating").delete().eq("match_id", matchId).eq("coach_id", userId).eq("aspect", "overall");
  return { ok: !error };
}

// Tagging screen: the whole list of tagged points of one match is saved at once
// (a few hundred rows at most). The database rules decide who may tag.
export async function saveMatchPoints(matchId: string, points: TagPoint[]) {
  const { supabase } = await client();
  const rows = points
    .filter(
      (p, i) =>
        p.seq === i + 1 &&
        Number.isInteger(p.set_no) && p.set_no >= 1 && p.set_no <= 7 &&
        (STROKES as readonly string[]).includes(p.stroke) &&
        (OUTCOMES as readonly string[]).includes(p.outcome),
    )
    .slice(0, 400)
    .map((p) => ({
      match_id: matchId,
      seq: p.seq,
      set_no: p.set_no,
      stroke: p.stroke,
      outcome: p.outcome,
      video_sec: p.video_sec == null || !Number.isFinite(p.video_sec) || p.video_sec < 0 ? null : Math.round(p.video_sec * 10) / 10,
    }));
  if (rows.length !== points.length) return { ok: false };
  const { error: delError } = await supabase.from("match_point").delete().eq("match_id", matchId);
  if (delError) return { ok: false };
  if (rows.length) {
    const { error } = await supabase.from("match_point").insert(rows);
    if (error) return { ok: false };
  }
  return { ok: true };
}

// A work point from the tags becomes a personal goal with the suggested exercises.
export async function addTagGoal(formData: FormData) {
  const { supabase } = await client();
  const id = str(formData, "event_id");
  const matchId = str(formData, "match_id");
  const path = `/matches/${id}/m/${matchId}`;
  const title = str(formData, "title").slice(0, 120);
  if (!title) to(path, "missing", "#tags");
  const { data, error } = await supabase
    .from("player_goal")
    .insert({ player_id: str(formData, "player_id"), title, note: str(formData, "note").slice(0, 1000) || null })
    .select("id")
    .single();
  if (error || !data) to(path, error?.code === "42501" ? "notAllowed" : "error", "#tags");
  const exercises = formData.getAll("exercise_id").map(String).filter(Boolean).slice(0, 5);
  if (exercises.length) {
    await supabase.from("player_goal_exercise").insert(exercises.map((exercise_id) => ({ goal_id: data.id, exercise_id })));
  }
  to(path, "goalAdded", "#tags");
}
