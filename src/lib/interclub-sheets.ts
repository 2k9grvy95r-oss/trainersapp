import type { SupabaseClient } from "@supabase/supabase-js";
import type { InterclubBoard, Round } from "@/lib/club";

type Published = {
  event_id: string; date: string; start_time: string | null; team: string | null; opponent: string | null;
  is_home: boolean | null; note: string | null; lineup_position: number; player: string; status: string;
};
export type Sheet = {
  id: string; date: string; time: string | null; team: string | null; opponent: string | null; is_home: boolean | null;
  division: string | null; note: string | null; draft: boolean; captain: string | null;
  players: { position: number; name: string; ranking: string | null; number: string | null; status: string }[];
};

// The lineups of one competition week for paper. The interclubleider also gets the drafts, the rankings and
// the member numbers for the match sheet; other members get what is published.
export async function loadSheets(supabase: SupabaseClient, club: string, round: Round, manage: boolean): Promise<Sheet[]> {
  const inRound = new Map(round.matches.map((m) => [m.event_id, m]));
  if (manage) {
    const [{ data: boardData }, { data: teams }] = await Promise.all([
      supabase.rpc("interclub_board", { p_club: club, p_from: round.from, p_to: round.to }),
      supabase.from("interclub_team").select("id, captain_player_id").eq("club_id", club),
    ]);
    const board = (boardData ?? { matches: [], players: [] }) as InterclubBoard;
    const byId = new Map(board.players.map((p) => [p.id, p]));
    const captainOf = new Map((teams ?? []).map((x) => [x.id as string, x.captain_player_id as string | null]));
    return board.matches.filter((m) => inRound.has(m.id)).map((m) => ({
      ...m,
      draft: !m.published,
      captain: byId.get((m.team_id && captainOf.get(m.team_id)) || "")?.name ?? null,
      players: m.lineup.map((l) => ({
        position: l.position, status: l.status, name: byId.get(l.player)?.name ?? "?",
        ranking: byId.get(l.player)?.ranking ?? null, number: byId.get(l.player)?.number ?? null,
      })),
    }));
  }
  const { data } = await supabase.rpc("club_published_lineups", { p_club: club, p_from: round.from, p_to: round.to });
  const rows = ((data ?? []) as Published[]).filter((r) => inRound.has(r.event_id));
  return [...new Map(rows.map((r) => [r.event_id, r])).values()].map((m) => ({
    id: m.event_id, date: m.date, time: m.start_time?.slice(0, 5) ?? null, team: m.team, opponent: m.opponent,
    is_home: m.is_home, division: inRound.get(m.event_id)?.division ?? null, note: m.note, draft: false, captain: null,
    players: rows.filter((r) => r.event_id === m.event_id)
      .map((r) => ({ position: r.lineup_position, name: r.player, ranking: null, number: null, status: r.status })),
  }));
}
