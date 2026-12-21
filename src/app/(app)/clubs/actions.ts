"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Club and group management. Every write runs as the logged-in user, so the
// database rules decide (admin, club manager of this club, ...).
// Results come back as ?msg=<key> on the page they were sent from.

const CLUB_ROLES = ["club_manager", "head_trainer", "trainer", "coach", "sparring", "tournament_leader"] as const;
const GROUP_KINDS = ["youth", "development", "competition", "recreational", "other"] as const;

function str(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function back(path: string, msg: string): never {
  revalidatePath(path);
  redirect(`${path}?msg=${msg}`);
}

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}

// --- Admin: clubs ---------------------------------------------------------

export async function createClub(formData: FormData) {
  const supabase = await client();
  const name = str(formData, "name");
  const provinceId = str(formData, "province_id");
  if (!name || !provinceId) back("/admin", "missing");
  const { data, error } = await supabase
    .from("club")
    .insert({
      name,
      province_id: provinceId,
      city: str(formData, "city") || null,
      tabt_code: str(formData, "tabt_code").toUpperCase() || null,
    })
    .select("id")
    .single();
  if (error || !data) back("/admin", error?.code === "23505" ? "duplicate" : "error");
  revalidatePath("/admin");
  redirect(`/clubs/${data.id}?msg=clubCreated`);
}

// --- Club: people and roles -------------------------------------------------

export async function assignRole(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const path = `/clubs/${clubId}`;
  const role = str(formData, "role");
  const email = str(formData, "email");
  if (!email || !(CLUB_ROLES as readonly string[]).includes(role)) back(path, "missing");
  const { data, error } = await supabase.rpc("assign_role", { p_email: email, p_role: role, p_club: clubId });
  if (error) back(path, error.code === "22023" ? "invalidEmail" : error.code === "42501" ? "notAllowed" : "error");
  back(path, data === "assigned" ? "roleAssigned" : "invited");
}

export async function removeRole(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const { error } = await supabase.from("role_assignment").delete().eq("id", str(formData, "id")).eq("club_id", clubId);
  back(`/clubs/${clubId}`, error ? "error" : "removed");
}

export async function withdrawInvitation(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const { error } = await supabase.from("invitation").delete().eq("id", str(formData, "id")).eq("club_id", clubId);
  back(`/clubs/${clubId}`, error ? "error" : "removed");
}

// --- Club: players ------------------------------------------------------------

export async function addPlayer(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const path = `/clubs/${clubId}`;
  const firstName = str(formData, "first_name");
  const lastName = str(formData, "last_name");
  if (!firstName || !lastName) back(path, "missing");
  const { error } = await supabase.from("player").insert({
    club_id: clubId,
    first_name: firstName,
    last_name: lastName,
    birth_date: str(formData, "birth_date") || null,
    ranking: str(formData, "ranking").toUpperCase() || null,
    member_number: str(formData, "member_number") || null,
    left_handed: formData.get("left_handed") === "on",
  });
  back(path, error ? (error.code === "23505" ? "duplicate" : "error") : "playerAdded");
}

export async function setPlayerActive(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const { error } = await supabase
    .from("player")
    .update({ active: formData.get("active") === "true" })
    .eq("id", str(formData, "id"))
    .eq("club_id", clubId);
  back(`/clubs/${clubId}`, error ? "error" : "saved");
}

// --- Groups ---------------------------------------------------------------------

export async function createGroup(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const path = `/clubs/${clubId}`;
  const name = str(formData, "name");
  const kind = str(formData, "kind");
  if (!name || !(GROUP_KINDS as readonly string[]).includes(kind)) back(path, "missing");
  const { data: season } = await supabase.from("season").select("id").eq("is_current", true).single();
  if (!season) back(path, "noSeason");
  const { data, error } = await supabase
    .from("training_group")
    .insert({ club_id: clubId, season_id: season.id, name, kind })
    .select("id")
    .single();
  if (error || !data) back(path, "error");
  revalidatePath(path);
  redirect(`/groups/${data.id}?msg=groupCreated`);
}

export async function renameGroup(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  const name = str(formData, "name");
  const kind = str(formData, "kind");
  const path = `/groups/${groupId}`;
  if (!name || !(GROUP_KINDS as readonly string[]).includes(kind)) back(path, "missing");
  const { error } = await supabase.from("training_group").update({ name, kind }).eq("id", groupId);
  back(path, error ? "error" : "saved");
}

export async function deleteGroup(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  const { data: group } = await supabase
    .from("training_group")
    .select("club_id, province_id, wing_id")
    .eq("id", groupId)
    .single();
  const { error } = await supabase.from("training_group").delete().eq("id", groupId);
  if (error) back(`/groups/${groupId}`, "error");
  revalidatePath("/groups");
  if (group?.club_id) redirect(`/clubs/${group.club_id}?msg=removed`);
  if (group?.province_id) redirect(`/regions/province/${group.province_id}?msg=removed`);
  if (group?.wing_id) redirect(`/regions/wing/${group.wing_id}?msg=removed`);
  redirect("/groups");
}

export async function addGroupMember(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  // One player (search result) or several ticked in the club list.
  const playerIds = [...new Set(formData.getAll("player_id").map(String).filter(Boolean))];
  const path = `/groups/${groupId}`;
  if (!playerIds.length) back(path, "missing");
  const { error } = await supabase
    .from("group_member")
    .insert(playerIds.map((player_id) => ({ group_id: groupId, player_id })));
  const msg = error ? (error.code === "23505" ? "duplicate" : "error") : "saved";
  // Regional groups: keep the name search open after adding.
  const q = str(formData, "q");
  if (q) {
    revalidatePath(path);
    redirect(`${path}?msg=${msg}&q=${encodeURIComponent(q)}`);
  }
  back(path, msg);
}

export async function removeGroupMember(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  const { error } = await supabase
    .from("group_member")
    .delete()
    .eq("group_id", groupId)
    .eq("player_id", str(formData, "player_id"));
  back(`/groups/${groupId}`, error ? "error" : "removed");
}

export async function addGroupTrainer(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  const userId = str(formData, "user_id");
  const path = `/groups/${groupId}`;
  if (!userId) back(path, "missing");
  const { error } = await supabase.from("group_trainer").insert({ group_id: groupId, user_id: userId });
  back(path, error ? (error.code === "23505" ? "duplicate" : "error") : "saved");
}

export async function removeGroupTrainer(formData: FormData) {
  const supabase = await client();
  const groupId = str(formData, "group_id");
  const { error } = await supabase
    .from("group_trainer")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", str(formData, "user_id"));
  back(`/groups/${groupId}`, error ? "error" : "removed");
}

// The player's own login (separate from the parents'): linked at the first login with this address.
export async function setPlayerLogin(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const email = str(formData, "login_email").toLowerCase();
  const path = `/players/${playerId}`;
  if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) back(path, "invalidEmail");
  const { error } = await supabase.from("player").update({ login_email: email || null }).eq("id", playerId);
  back(path, error ? "error" : "saved");
}

// Birth date and left-handed on the player profile, also for players from TabT.
export async function setPlayerDetails(formData: FormData) {
  const supabase = await client();
  const playerId = str(formData, "player_id");
  const path = `/players/${playerId}`;
  const { error } = await supabase.rpc("set_player_details", {
    p_player: playerId,
    p_birth_date: str(formData, "birth_date") || null,
    p_left_handed: formData.get("left_handed") === "on",
  });
  back(path, error ? (error.code === "42501" ? "notAllowed" : "error") : "saved");
}

// --- New season: carry the groups over ---------------------------------------

export async function copyGroupsToSeason(formData: FormData) {
  const supabase = await client();
  const clubId = str(formData, "club_id");
  const path = `/clubs/${clubId}`;
  const { data, error } = await supabase.rpc("copy_groups_to_season", {
    p_club: clubId,
    p_to: str(formData, "season_id"),
    p_members: formData.get("members") === "on",
  });
  if (error) back(path, error.code === "42501" ? "notAllowed" : "error");
  back(path, Number(data ?? 0) > 0 ? "groupsCopied" : "nothingCopied");
}
