"use server";

import { createClient } from "@/lib/supabase/server";

// Every PDF of a report is written to the audit log before the print dialog opens.
export async function logReportPrint(playerId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_view", { p_action: "PRINT_REPORT", p_player: playerId });
  return !error;
}
