import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { TacticBoard } from "@/components/tactic-board";
import type { BoardData } from "@/lib/board";
import { saveTacticBoard } from "./actions";

export type MatchInfo = { id: string; event_id: string; label: string };

// Title + drawing + (for a match) "show to the player", saved with one button.
export async function BoardForm({
  id,
  title,
  data,
  match,
  showPlayer,
}: {
  id?: string;
  title?: string;
  data?: BoardData | null;
  match: MatchInfo | null;
  showPlayer?: boolean;
}) {
  const t = await getTranslations("tactics");
  return (
    <form action={saveTacticBoard} className="flex flex-col gap-3">
      {id && <input type="hidden" name="id" value={id} />}
      {match && <input type="hidden" name="match_id" value={match.id} />}
      <input name="title" defaultValue={title ?? ""} maxLength={120} placeholder={t("titlePlaceholder")} aria-label={t("titleLabel")} className="input" />
      <TacticBoard name="board" initial={data} />
      {match && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="show_player" defaultChecked={!!showPlayer} />
          {t("showPlayer")}
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-primary">{t("save")}</button>
        {match && (
          <Link href={`/matches/${match.event_id}/m/${match.id}#boards`} className="text-sm text-brand hover:underline">
            ← {match.label}
          </Link>
        )}
      </div>
    </form>
  );
}
