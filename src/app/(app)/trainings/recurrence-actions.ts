"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { COMMUNITIES, isIsoDate, type Community, type DayOff } from "@/lib/recurrence";

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}

// For the series form: the community whose school holidays apply, and the closed days of the group.
export async function recurrenceInfo(groupId: string): Promise<{ community: Community; closed: DayOff[] }> {
  const supabase = await client();
  const [{ data: comm }, { data: closed }] = await Promise.all([
    supabase.rpc("group_community", { p_group: groupId }),
    supabase.rpc("group_closed_days", { p_group: groupId }),
  ]);
  const community = (COMMUNITIES as readonly string[]).includes(String(comm)) ? (comm as Community) : "nl";
  return {
    community,
    closed: ((closed ?? []) as { starts_on: string; ends_on: string; reason: string | null }[]).map((d) => ({
      starts_on: d.starts_on,
      ends_on: d.ends_on,
      kind: "closed" as const,
      name: d.reason || "—",
    })),
  };
}

// Closed days of a group, club or province. "back" is the page to return to.
function safeBack(formData: FormData) {
  const back = String(formData.get("back") ?? "/");
  return back.startsWith("/") && !back.startsWith("//") ? back : "/";
}

export async function addClosedDay(formData: FormData) {
  const supabase = await client();
  const back = safeBack(formData);
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const scope = get("scope");
  const id = get("scope_id");
  const starts = get("starts_on");
  const ends = get("ends_on") || starts;
  if (!["group", "club", "province"].includes(scope) || !id || !isIsoDate(starts) || !isIsoDate(ends) || ends < starts) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}msg=missing`);
  }
  const { error } = await supabase
    .from("closed_day")
    .insert({ [`${scope}_id`]: id, starts_on: starts, ends_on: ends, reason: get("reason").slice(0, 120) || null });
  revalidatePath(back.split("?")[0]);
  redirect(`${back}${back.includes("?") ? "&" : "?"}msg=${error ? (error.code === "42501" ? "notAllowed" : "error") : "saved"}`);
}

export async function removeClosedDay(formData: FormData) {
  const supabase = await client();
  const back = safeBack(formData);
  const { error } = await supabase.from("closed_day").delete().eq("id", String(formData.get("id") ?? ""));
  revalidatePath(back.split("?")[0]);
  redirect(`${back}${back.includes("?") ? "&" : "?"}msg=${error ? "error" : "removed"}`);
}
