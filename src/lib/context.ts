import { cache } from "react";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getHeaderInfo } from "@/lib/supabase/server";
import { HATS, hatKey, hatOf, type Hat } from "@/lib/hats";

// One "context" = one hat ("pet") at one place: trainer at a club or a province, club work at a
// club, a board of a province, wing or federation, a player record, or a child. The roles and
// club functions the user has there are the tasks of that hat.
export type AppContext = {
  hat: Hat;
  role: string; // key of the hat in the database (hat_trainer, hat_club, hat_board, player, sparring, parent, admin)
  scope_type: "platform" | "federation" | "wing" | "province" | "club";
  scope_id: string | null;
  scope_name: string;
  player_id: string | null;
  tasks: string[];
};

export const CONTEXT_COOKIE = "ctx";

export function contextKey(c: Pick<AppContext, "role" | "scope_id" | "player_id">) {
  return [c.role, c.scope_id ?? "", c.player_id ?? ""].join(":");
}

// Does this hat hold one of these roles or functions?
export function hasTask(c: AppContext | null | undefined, tasks: readonly string[]) {
  return !!c && c.tasks.some((t) => tasks.includes(t));
}

// Once per request (layout and page both need it).
const loadContexts = cache(async (supabase: SupabaseClient): Promise<AppContext[]> => {
  const { data, error } = await supabase.rpc("my_hats");
  if (error) throw error;
  return ((data ?? []) as Omit<AppContext, "hat">[]).map((c) => ({ ...c, hat: hatOf(c.role) }));
});

export async function getContexts(supabase: SupabaseClient): Promise<AppContext[]> {
  return loadContexts(supabase);
}

// The current context: the cookie, else the last one saved on the profile, else the first.
// The database makes the same choice (active_profile). Keys saved before the hats existed
// ("trainer:<club>:") open the hat they belong to.
// userId is kept for the callers; the saved profile comes with the header info.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function getCurrentContext(supabase: SupabaseClient, _userId?: string) {
  const contexts = await getContexts(supabase);
  const fromCookie = hatKey((await cookies()).get(CONTEXT_COOKIE)?.value);
  let current = contexts.find((c) => contextKey(c) === fromCookie);
  if (!current) {
    const saved = hatKey((await getHeaderInfo())?.last_context);
    current = contexts.find((c) => contextKey(c) === saved) ?? contexts[0];
  }
  return { contexts, current: current ?? null };
}

// The hats someone has, in their fixed order, each with its places.
export function groupHats(contexts: AppContext[]) {
  return HATS.map((hat) => ({ hat, places: contexts.filter((c) => c.hat === hat) })).filter((g) => g.places.length > 0);
}

// Tasks that prepare or give trainings.
export const TRAINING_ROLES = ["admin", "head_trainer", "trainer", "provincial_trainer", "club_manager", "provincial_manager"];
