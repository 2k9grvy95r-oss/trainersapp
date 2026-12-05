import { cache } from "react";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getHeaderInfo } from "@/lib/supabase/server";

// One "context" = one profile the user can act as: a role at a level
// (club, province, wing, federation), a player profile, or a parent link.
export type AppContext = {
  role: string;
  scope_type: "platform" | "federation" | "wing" | "province" | "club";
  scope_id: string | null;
  scope_name: string;
  player_id: string | null;
};

export const CONTEXT_COOKIE = "ctx";

export function contextKey(c: Pick<AppContext, "role" | "scope_id" | "player_id">) {
  return [c.role, c.scope_id ?? "", c.player_id ?? ""].join(":");
}

// Once per request (layout and page both need it).
const loadContexts = cache(async (supabase: SupabaseClient): Promise<AppContext[]> => {
  const { data, error } = await supabase.rpc("my_contexts");
  if (error) throw error;
  return (data ?? []) as AppContext[];
});

export async function getContexts(supabase: SupabaseClient): Promise<AppContext[]> {
  return loadContexts(supabase);
}

// The current context: the cookie, else the last one saved on the profile, else the first.
// userId is kept for the callers; the saved profile comes with the header info.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function getCurrentContext(supabase: SupabaseClient, _userId?: string) {
  const contexts = await getContexts(supabase);
  const fromCookie = (await cookies()).get(CONTEXT_COOKIE)?.value;
  let current = contexts.find((c) => contextKey(c) === fromCookie);
  if (!current) {
    const saved = (await getHeaderInfo())?.last_context;
    current = contexts.find((c) => contextKey(c) === saved) ?? contexts[0];
  }
  return { contexts, current: current ?? null };
}

// Roles that prepare or give trainings.
export const TRAINING_ROLES = ["admin", "head_trainer", "trainer", "provincial_trainer", "club_manager", "provincial_manager"];
