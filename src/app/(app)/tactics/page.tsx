import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { BoardView } from "@/components/tactic-board";
import { emptyBoard, parseBoard } from "@/lib/board";

type Row = {
  id: string;
  title: string;
  data: unknown;
  updated_at: string;
  match: { opponent_name: string | null; player: { first_name: string; last_name: string } | null } | null;
};

// The coach's tactic boards: newest first, with a small picture of each drawing.
export default async function TacticsPage({ searchParams }: PageProps<"/tactics">) {
  const { msg } = await searchParams;
  const t = await getTranslations("tactics");
  const tm = await getTranslations("matches");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const { data } = await supabase
    .from("tactic_board")
    .select("id, title, data, updated_at, match(opponent_name, player(first_name, last_name))")
    .eq("created_by", user!.id)
    .order("updated_at", { ascending: false })
    .limit(60);
  const rows = (data ?? []) as unknown as Row[];
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t("title")}</h1>
        <Link href="/tactics/new" className="btn-primary">＋ {t("new")}</Link>
      </div>
      <Flash msg={msg} />
      <p className="text-sm text-slate-500">{t("intro")}</p>
      {!rows.length && <p className="card text-slate-600">{t("none")}</p>}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rows.map((r) => {
          const b = parseBoard(r.data) ?? emptyBoard();
          const who = r.match
            ? [r.match.player ? `${r.match.player.first_name} ${r.match.player.last_name}` : null, r.match.opponent_name].filter(Boolean).join(` ${tm("vs")} `)
            : null;
          return (
            <li key={r.id}>
              <Link href={`/tactics/${r.id}`} className="card flex h-full flex-col gap-1 p-2">
                <BoardView data={b} className="aspect-[4/3] w-full rounded-lg ring-1 ring-slate-100" />
                <span className="truncate text-sm font-semibold">{r.title || t("untitled")}</span>
                <span className="truncate text-xs text-slate-500">{[who, date.format(new Date(r.updated_at))].filter(Boolean).join(" · ")}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
