// Loading and saving a tournament on the server: the whole tournament comes from public.tournament_state,
// an action from engine.ts runs on it, and the changed rows go back in one go with public.tournament_apply.
// If someone else saved in between (revision changed, error 40001), it loads again and runs the action again.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Tx, TournamentError, type State } from "./engine.ts";

export async function loadState(supabase: SupabaseClient, id: string): Promise<State | null> {
  const { data, error } = await supabase.rpc("tournament_state", { p_tournament: id });
  if (error) {
    if (error.code === "42501" || error.code === "P0002") return null;
    throw error;
  }
  return (data as State | null) ?? null;
}

export async function runAction<T>(supabase: SupabaseClient, id: string, action: (tx: Tx) => T, device = "web"): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const state = await loadState(supabase, id);
    if (!state) throw new TournamentError("Tornooi niet gevonden of geen toegang", 404);
    const tx = new Tx(state);
    const result = action(tx);
    const changes = tx.list();
    if (!changes.length) return result;
    const { error } = await supabase.rpc("tournament_apply", {
      p_tournament: id,
      p_revision: state.tournament.revision,
      p_changes: changes,
      p_what: tx.logs.join("; ").slice(0, 500) || null,
      p_device: device,
    });
    if (!error) return result;
    if (error.code !== "40001" || attempt >= 3) throw new TournamentError(error.message, 500);
  }
}
