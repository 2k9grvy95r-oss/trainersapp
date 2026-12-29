import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Where this club keeps its books when that is only in its own Nextcloud; null = in this app. */
export async function booksUrl(supabase: SupabaseClient, type: string, org: string): Promise<string | null> {
  const { data } = await supabase.rpc("link_lead_url", { p_part: "fin_category", p_type: type, p_org: org });
  return typeof data === "string" && /^https?:\/\//.test(data) ? data : null;
}

/** For the pages that are then not used here: back to the finances, where the reference is. */
export async function booksHere(supabase: SupabaseClient, type: string, org: string) {
  if (await booksUrl(supabase, type, org)) redirect(`/org/${type}/${org}/finance`);
}
