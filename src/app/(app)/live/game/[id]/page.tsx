import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import { LiveScorer, type GameInfo } from "@/components/live-scorer";

// One game: big buttons for whoever is at the table, a live scoreboard for everyone else.
export default async function LiveGamePage({ params }: PageProps<"/live/game/[id]">) {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("live_game_info", { p_game: id });
  if (!data) notFound();
  const { url, key } = supabaseEnv();
  return <LiveScorer url={url} anonKey={key} initial={data as GameInfo} />;
}
