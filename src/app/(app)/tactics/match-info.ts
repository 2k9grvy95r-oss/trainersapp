import type { SupabaseClient } from "@supabase/supabase-js";
import type { MatchInfo } from "./board-form";

// "Jan Peeters – Opponent" for the link back to the match.
export async function matchInfo(supabase: SupabaseClient, matchId: string | null | undefined, vs: string): Promise<MatchInfo | null> {
  if (!matchId) return null;
  const { data } = await supabase
    .from("match")
    .select("id, event_id, opponent_name, player(first_name, last_name)")
    .eq("id", matchId)
    .maybeSingle();
  if (!data) return null;
  const p = data.player as unknown as { first_name: string; last_name: string } | null;
  const label = [p ? `${p.first_name} ${p.last_name}` : null, data.opponent_name].filter(Boolean).join(` ${vs} `);
  return { id: data.id, event_id: data.event_id, label };
}
