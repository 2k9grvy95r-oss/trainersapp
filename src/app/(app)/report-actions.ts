"use server";

import { createClient } from "@/lib/supabase/server";

// Every printed report (player, group, club, match day) is written to the audit log
// before the print dialog opens.
export async function logReportPrintOf(kind: "player" | "group" | "club" | "club_report" | "event" | "province" | "wing", id: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_report_print", { p_kind: kind, p_id: id });
  return !error;
}
