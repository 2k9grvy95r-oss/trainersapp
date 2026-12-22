import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { BoardView } from "@/components/tactic-board";
import { emptyBoard, parseBoard } from "@/lib/board";
import { BoardForm } from "../board-form";
import { matchInfo } from "../match-info";
import { deleteTacticBoard } from "../actions";

export default async function TacticPage({ params, searchParams }: PageProps<"/tactics/[id]">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("tactics");
  const tm = await getTranslations("matches");
  const { supabase, user } = await requireUser();
  const { data: row } = await supabase
    .from("tactic_board")
    .select("id, created_by, match_id, title, data, show_player, profile:created_by(full_name)")
    .eq("id", id)
    .maybeSingle();
  if (!row) notFound();
  const data = parseBoard(row.data) ?? emptyBoard();
  const match = await matchInfo(supabase, row.match_id, tm("vs"));
  const mine = row.created_by === user!.id;
  const author = (row.profile as unknown as { full_name: string | null } | null)?.full_name;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link href="/tactics" className="text-sm text-brand hover:underline">← {t("title")}</Link>
        <h1 className="page-title">{row.title || t("untitled")}</h1>
        {match && <p className="text-slate-600">{match.label}</p>}
      </div>
      <Flash msg={msg} />
      {mine ? (
        <>
          <BoardForm id={row.id} title={row.title} data={data} match={match} showPlayer={row.show_player} />
          <form action={deleteTacticBoard} data-confirm className="border-t border-slate-200 pt-3">
            <input type="hidden" name="id" value={row.id} />
            <button className="text-sm text-red-700 hover:underline">{t("delete")}</button>
          </form>
        </>
      ) : (
        <>
          <BoardView data={data} className="w-full rounded-xl ring-1 ring-slate-200" label={row.title || t("untitled")} />
          {author && <p className="text-sm text-slate-500">{t("by", { name: author })}</p>}
          {match && (
            <Link href={`/matches/${match.event_id}/m/${match.id}#boards`} className="text-sm text-brand hover:underline">
              ← {match.label}
            </Link>
          )}
        </>
      )}
    </div>
  );
}
