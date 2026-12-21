import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import { loadState } from "@/lib/tournament/server.ts";
import { PlayBoard } from "./play-board";

// Entering results and calling matches to the tables during the tournament.
// The page is kept by the service worker and works on without internet (see src/lib/tournament/sync.ts).
export default async function PlayPage({ params }: PageProps<"/tournaments/[id]/play">) {
  const { id } = await params;
  const { supabase } = await requireUser();
  const state = await loadState(supabase, id);
  if (!state) notFound();
  const { url, key } = supabaseEnv();
  return <PlayBoard url={url} anonKey={key} initial={state} />;
}
