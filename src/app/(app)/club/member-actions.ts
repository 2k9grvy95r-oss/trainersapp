"use server";

import { backTo, client, done, errMsg, uuid } from "@/lib/form-actions";
import { MEMBERSHIPS } from "@/lib/member-status";

const isId = (v: string) => /^[0-9a-f-]{36}$/.test(v);

// Only the members whose choice changed are sent, so two people can work on the list at once.
export async function saveStatuses(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = backTo(fd, `/club/${club}/statuses`);
  const changed: Record<string, string | null> = {};
  for (const [name, value] of fd.entries()) {
    const id = name.startsWith("status_") ? name.slice(7) : "";
    if (!isId(id) || typeof value !== "string" || value === fd.get(`was_${id}`)) continue;
    changed[id] = (MEMBERSHIPS as readonly string[]).includes(value) ? value : null;
  }
  const { error } = await supabase.rpc("set_member_statuses", { p_club: club, p_statuses: changed });
  done(back, errMsg(error) ?? "saved");
}

// Charge a fee plan to every active member with a status.
export async function addFeesByStatus(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { data: plan } = await supabase.from("fee_plan").select("club_id").eq("id", uuid(fd, "plan_id")).maybeSingle();
  if (!plan) done(back, "error");
  const { data, error: readError } = await supabase
    .from("player").select("id").eq("club_id", plan.club_id).eq("membership", String(fd.get("status"))).eq("active", true).is("deleted_at", null);
  if (readError) done(back, errMsg(readError) ?? "error");
  if (!data?.length) done(back, "missing");
  const { error } = await supabase.rpc("add_member_fees", { p_plan: uuid(fd, "plan_id"), p_players: data.map((p) => p.id) });
  done(back, errMsg(error) ?? "saved");
}
