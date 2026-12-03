"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Provincial and wing groups and their people. The database rules decide who may.

export type RegionKind = "province" | "wing";
const GROUP_KINDS = ["youth", "development", "competition", "recreational", "other"] as const;
const REGION_ROLES: Record<RegionKind, readonly string[]> = {
  province: ["provincial_manager", "provincial_trainer"],
  wing: ["technical_director"],
};

function str(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function region(formData: FormData) {
  const kind = str(formData, "kind") as RegionKind;
  const id = str(formData, "region_id");
  if ((kind !== "province" && kind !== "wing") || !id) redirect("/regions");
  return { kind, id, path: `/regions/${kind}/${id}` };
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

export async function createRegionalGroup(formData: FormData) {
  const supabase = await client();
  const { kind, id, path } = region(formData);
  const name = str(formData, "name");
  const groupKind = str(formData, "group_kind");
  if (!name || !(GROUP_KINDS as readonly string[]).includes(groupKind)) back(path, "missing");
  const { data: season } = await supabase.from("season").select("id").eq("is_current", true).single();
  if (!season) back(path, "noSeason");
  const { data, error } = await supabase
    .from("training_group")
    .insert({ season_id: season.id, name, kind: groupKind, [kind === "province" ? "province_id" : "wing_id"]: id })
    .select("id")
    .single();
  if (error || !data) back(path, error?.code === "42501" ? "notAllowed" : "error");
  revalidatePath(path);
  redirect(`/groups/${data.id}?msg=groupCreated`);
}

export async function assignRegionalRole(formData: FormData) {
  const supabase = await client();
  const { kind, id, path } = region(formData);
  const role = str(formData, "role");
  const email = str(formData, "email");
  if (!email || !REGION_ROLES[kind].includes(role)) back(path, "missing");
  const { data, error } = await supabase.rpc("assign_role", {
    p_email: email,
    p_role: role,
    ...(kind === "province" ? { p_province: id } : { p_wing: id }),
  });
  if (error) back(path, error.code === "22023" ? "invalidEmail" : error.code === "42501" ? "notAllowed" : "error");
  back(path, data === "assigned" ? "roleAssigned" : "invited");
}

export async function removeRegionalRole(formData: FormData) {
  const supabase = await client();
  const { kind, id, path } = region(formData);
  const { error } = await supabase
    .from("role_assignment")
    .delete()
    .eq("id", str(formData, "id"))
    .eq(kind === "province" ? "province_id" : "wing_id", id);
  back(path, error ? "error" : "removed");
}

export async function withdrawRegionalInvitation(formData: FormData) {
  const supabase = await client();
  const { kind, id, path } = region(formData);
  const { error } = await supabase
    .from("invitation")
    .delete()
    .eq("id", str(formData, "id"))
    .eq(kind === "province" ? "province_id" : "wing_id", id);
  back(path, error ? "error" : "removed");
}
