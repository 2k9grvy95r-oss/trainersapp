import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { MatchTagger } from "@/components/match-tagger";
import type { TagPoint } from "@/lib/tags";

// Tagging screen of one match (coach and the player's trainers).
export default async function TagPage({ params }: PageProps<"/matches/[id]/m/[match]/tag">) {
  const { id, match: matchId } = await params;
  const t = await getTranslations("tags");
  const tm = await getTranslations("matches");
  const { supabase } = await requireUser();
  const { data: match } = await supabase
    .from("match")
    .select("id, opponent_name, player(first_name, last_name)")
    .eq("id", matchId)
    .eq("event_id", id)
    .maybeSingle();
  if (!match) notFound();
  const { data: canTag } = await supabase.rpc("can_comment_match", { p_match: matchId });
  if (!canTag) notFound();
  const { data: points } = await supabase
    .from("match_point")
    .select("seq, set_no, stroke, outcome, video_sec")
    .eq("match_id", matchId)
    .order("seq");
  const player = match.player as unknown as { first_name: string; last_name: string } | null;
  const initial = ((points ?? []) as TagPoint[]).map((p) => ({ ...p, video_sec: p.video_sec == null ? null : Number(p.video_sec) }));

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link href={`/matches/${id}/m/${matchId}#tags`} className="text-sm text-brand hover:underline">
          ← {t("backToMatch")}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-slate-600">
          {player?.first_name} {player?.last_name} {tm("vs")} {match.opponent_name || tm("unknownOpponent")}
        </p>
      </div>
      <MatchTagger
        matchId={matchId}
        playerName={player?.first_name ?? ""}
        opponentName={match.opponent_name || tm("unknownOpponent")}
        initial={initial}
      />
    </div>
  );
}
