"use server";

import { backTo, client, done, errMsg, int, str, uuid, uuids } from "@/lib/form-actions";
import { CLUB_PHOTOS } from "@/lib/club-photo";

// Open to everyone: trial trainings, guests of a camp, club news with photos, and the club ladder.

// --- Trial training ----------------------------------------------------------------------

export async function setTrialSpots(fd: FormData) {
  const { supabase } = await client();
  const group = uuid(fd, "group_id");
  const { error } = await supabase.rpc("set_group_trial_spots", { p_group: group, p_spots: int(fd, "trial_spots", 0) ?? 0 });
  done(`/groups/${group}?tab=settings`, errMsg(error) ?? "saved");
}

export async function setTrialCame(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.rpc("set_trial_came", { p_application: uuid(fd, "id"), p_came: str(fd, "came") === "1" });
  done(backTo(fd, "/trainings"), errMsg(error) ?? "saved");
}

// --- Guests of a camp ----------------------------------------------------------------------

export async function setCampGuest(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/camps");
  const id = uuid(fd, "id");
  // The buttons "paid" and "not paid" stand after the list in the same form: the last one counts.
  const action = String(fd.getAll("action").at(-1) ?? "");
  const q = supabase.from("camp_guest");
  const { data, error } =
    action === "remove" ? await q.delete().eq("id", id).select("id")
    : action === "paid" || action === "unpaid"
      ? await q.update({ paid_at: action === "paid" ? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date()) : null }).eq("id", id).select("id")
      : await q.update({ status: action, updated_at: new Date().toISOString() }).eq("id", id).select("id");
  done(back, errMsg(error) ?? (data?.length ? "saved" : "notAllowed"));
}

// --- News ------------------------------------------------------------------------------------

export async function saveNews(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = `/club/${club}/news`;
  const row = { title: str(fd, "title"), body: str(fd, "body"), public: fd.get("public") === "on" };
  if (!row.title) done(back, "missing");
  const id = str(fd, "id");
  const { data, error } = id
    ? await supabase.from("club_news").update(row).eq("id", uuid(fd, "id")).select("id").maybeSingle()
    : await supabase.from("club_news").insert({ ...row, club_id: club }).select("id").single();
  if (error || !data) done(back, errMsg(error) ?? "notAllowed");
  if (fd.get("announce") === "on") {
    const { error: sendError } = await supabase.rpc("announce_club_news", { p_news: data.id });
    if (sendError) done(back, errMsg(sendError) ?? "error");
  }
  done(back, "saved");
}

export async function deleteNews(fd: FormData) {
  const { supabase } = await client();
  const id = uuid(fd, "id");
  const { data: photos } = await supabase.from("club_news_photo").select("path").eq("news_id", id);
  const { error } = await supabase.from("club_news").delete().eq("id", id);
  if (!error && photos?.length) await supabase.storage.from(CLUB_PHOTOS).remove(photos.map((p) => p.path));
  done(backTo(fd, "/club"), errMsg(error) ?? "removed");
}

// The browser already put the file in the store; this adds it to the news item. It stays hidden until checkPhoto.
export async function addNewsPhoto(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.from("club_news_photo").insert({ news_id: uuid(fd, "news_id"), path: str(fd, "path") });
  done(backTo(fd, "/club"), errMsg(error) ?? "photoAdded");
}

export async function checkPhoto(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  if (fd.get("complete") !== "on") done(back, "missing");
  const id = uuid(fd, "id");
  const { error } = await supabase.rpc("check_club_photo", { p_photo: id, p_players: uuids(fd, "player") });
  if (error) done(back, error.code === "22023" ? "photoNoConsent" : (errMsg(error) ?? "error"));
  const { error: textError } = await supabase.from("club_news_photo").update({ caption: str(fd, "caption") || null }).eq("id", id);
  done(back, errMsg(textError) ?? "saved");
}

export async function deletePhoto(fd: FormData) {
  const { supabase } = await client();
  const { data, error } = await supabase.from("club_news_photo").delete().eq("id", uuid(fd, "id")).select("path").maybeSingle();
  if (data) await supabase.storage.from(CLUB_PHOTOS).remove([data.path]);
  done(backTo(fd, "/club"), errMsg(error) ?? (data ? "removed" : "notAllowed"));
}

// --- The ladder --------------------------------------------------------------------------------

export async function saveLadder(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = `/club/${club}/ladder`;
  const row = { name: str(fd, "name"), reach: int(fd, "reach"), days: int(fd, "days", 3), active: fd.get("active") === "on" };
  if (!row.name || !row.reach || !row.days) done(back, "missing");
  const { error } = str(fd, "id")
    ? await supabase.from("ladder").update(row).eq("id", uuid(fd, "id"))
    : await supabase.from("ladder").insert({ ...row, active: true, club_id: club });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteLadder(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.from("ladder").delete().eq("id", uuid(fd, "id"));
  done(backTo(fd, "/club"), errMsg(error) ?? "removed");
}

export async function addLadderPlayers(fd: FormData) {
  const { supabase } = await client();
  const players = uuids(fd, "player");
  if (!players.length) done(backTo(fd, "/club"), "missing");
  const { error } = await supabase.rpc("ladder_add", { p_ladder: uuid(fd, "ladder_id"), p_players: players });
  done(backTo(fd, "/club"), errMsg(error) ?? "saved");
}

/** Everything on a ladder goes through the database: op = join, leave, up, down, ranking, challenge, result or cancel. */
export async function ladderAction(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const op = str(fd, "op");
  const ladder = uuid(fd, "ladder_id");
  const player = uuid(fd, "player_id");
  const match = uuid(fd, "match_id");
  if (op === "join" || op === "leave") {
    const { error } = await supabase.rpc(`ladder_${op}`, { p_ladder: ladder, p_player: player });
    done(back, errMsg(error) ?? "saved");
  }
  if (op === "up" || op === "down") {
    const { error } = await supabase.rpc("ladder_move", { p_ladder: ladder, p_player: player, p_up: op === "up" });
    done(back, errMsg(error) ?? "saved");
  }
  if (op === "ranking") {
    const { error } = await supabase.rpc("ladder_by_ranking", { p_ladder: ladder });
    done(back, errMsg(error) ?? "saved");
  }
  if (op === "challenge") {
    const { error } = await supabase.rpc("ladder_challenge", { p_ladder: ladder, p_challenger: player, p_opponent: uuid(fd, "opponent_id") });
    done(back, error?.code === "23505" ? "ladderBusy" : error?.code === "22023" ? "ladderTooFar" : (errMsg(error) ?? "ladderChallenged"));
  }
  if (op === "result") {
    const mine = int(fd, "sets_challenger", 0), other = int(fd, "sets_opponent", 0);
    if (mine == null || other == null || mine === other) done(back, "missing");
    const { error } = await supabase.rpc("ladder_result", { p_match: match, p_challenger: mine, p_opponent: other });
    done(back, errMsg(error) ?? "saved");
  }
  if (op === "cancel") {
    const { error } = await supabase.rpc("ladder_cancel", { p_match: match });
    done(back, errMsg(error) ?? "saved");
  }
  done(back, "error");
}
