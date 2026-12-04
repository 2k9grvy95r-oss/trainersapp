"use server";

import { createClient } from "@/lib/supabase/server";

// Every PDF of a group report is written to the audit log before the print dialog opens.
export async function logGroupReportPrint(groupId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_group_report", { p_group: groupId });
  return !error;
}
