// Works out the rankings over several tournaments and saves the result, for the people who only read it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadState } from "./server.ts";
import { seasonRanking } from "./season-ranking.ts";
import type { State } from "./engine.ts";

/** One ranking, or every ranking a tournament counts for. */
export async function refreshRankings(supabase: SupabaseClient, which: { ranking: string } | { tournament: string }) {
  let ids = "ranking" in which ? [which.ranking] : [];
  if ("tournament" in which) {
    const { data } = await supabase.from("tournament_ranking_tournament").select("ranking_id").eq("tournament_id", which.tournament);
    ids = (data ?? []).map((r) => r.ranking_id as string);
  }
  if (!ids.length) return;
  const { data: rankings } = await supabase
    .from("tournament_ranking").select("id, best, per_series, points, tournament_ranking_tournament(tournament_id)").in("id", ids);
  const members = (r: { tournament_ranking_tournament: unknown }) => (r.tournament_ranking_tournament as { tournament_id: string }[]).map((x) => x.tournament_id);
  const all = [...new Set((rankings ?? []).flatMap(members))];
  const states = new Map((await Promise.all(all.map((id) => loadState(supabase, id)))).filter((s): s is State => !!s).map((s) => [s.tournament.id, s]));
  for (const r of rankings ?? []) {
    // A tournament this person may not see: leave the saved result alone.
    const list = members(r).map((id) => states.get(id));
    if (list.some((s) => !s)) continue;
    const standings = seasonRanking(list as State[], { best: r.best, perSeries: r.per_series, points: r.points });
    await supabase.from("tournament_ranking").update({ standings, updated_at: new Date().toISOString() }).eq("id", r.id);
  }
}
