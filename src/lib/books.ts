import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";

async function leadUrl(supabase: SupabaseClient, part: string, type: string, org: string): Promise<string | null> {
  const { data } = await supabase.rpc("link_lead_url", { p_part: part, p_type: type, p_org: org });
  return typeof data === "string" && /^https?:\/\//.test(data) ? data : null;
}

/** Where this club keeps its books when that is only in its own Nextcloud; null = in this app. */
export const booksUrl = (supabase: SupabaseClient, type: string, org: string) => leadUrl(supabase, "fin_category", type, org);

/** The same for its members, their parents and the fees. */
export const membersUrl = (supabase: SupabaseClient, club: string) => leadUrl(supabase, "player", "club", club);

/** For the pages that are then not used here: back to the finances, where the reference is. */
export async function booksHere(supabase: SupabaseClient, type: string, org: string) {
  if (await booksUrl(supabase, type, org)) redirect(`/org/${type}/${org}/finance`);
}
