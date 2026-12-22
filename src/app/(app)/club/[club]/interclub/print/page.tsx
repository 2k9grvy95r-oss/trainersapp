import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { pickRound, seasonRounds, type InterclubBoard, type SeasonMatch } from "@/lib/club";
import { dayDate, todayBrussels } from "@/lib/volunteer";

type Published = {
  event_id: string; date: string; start_time: string | null; team: string | null; opponent: string | null;
  is_home: boolean | null; note: string | null; lineup_position: number; player: string; status: string;
};
type Sheet = {
  id: string; date: string; time: string | null; team: string | null; opponent: string | null; is_home: boolean | null;
  division: string | null; note: string | null; draft: boolean; captain: string | null;
  players: { position: number; name: string; ranking: string | null; number: string | null; status: string }[];
};

// The lineups of one competition week on paper (A4), to hang up in the hall. The interclubleider also gets the
// drafts and the member numbers for the match sheet; other members get what is published.
export default async function InterclubPrintPage({ params, searchParams }: PageProps<"/club/[club]/interclub/print">) {
  const { club } = await params;
  const sp = await searchParams;
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: manage }, { data: seasonMatches }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.rpc("interclub_season_matches", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const round = pickRound(seasonRounds((seasonMatches ?? []) as SeasonMatch[]), todayBrussels(), typeof sp.round === "string" ? sp.round : undefined);
  const inRound = new Set(round?.matches.map((m) => m.event_id));

  let sheets: Sheet[] = [];
  if (round && manage) {
    const [{ data: boardData }, { data: teams }] = await Promise.all([
      supabase.rpc("interclub_board", { p_club: club, p_from: round.from, p_to: round.to }),
      supabase.from("interclub_team").select("id, captain_player_id").eq("club_id", club),
    ]);
    const board = (boardData ?? { matches: [], players: [] }) as InterclubBoard;
    const byId = new Map(board.players.map((p) => [p.id, p]));
    const captainOf = new Map((teams ?? []).map((x) => [x.id as string, x.captain_player_id as string | null]));
    sheets = board.matches.filter((m) => inRound.has(m.id)).map((m) => ({
      ...m,
      draft: !m.published,
      captain: byId.get((m.team_id && captainOf.get(m.team_id)) || "")?.name ?? null,
      players: m.lineup.map((l) => ({
        position: l.position, status: l.status, name: byId.get(l.player)?.name ?? "?",
        ranking: byId.get(l.player)?.ranking ?? null, number: byId.get(l.player)?.number ?? null,
      })),
    }));
  } else if (round) {
    const { data } = await supabase.rpc("club_published_lineups", { p_club: club, p_from: round.from, p_to: round.to });
    const rows = ((data ?? []) as Published[]).filter((r) => inRound.has(r.event_id));
    sheets = [...new Map(rows.map((r) => [r.event_id, r])).values()].map((m) => ({
      id: m.event_id, date: m.date, time: m.start_time?.slice(0, 5) ?? null, team: m.team, opponent: m.opponent,
      is_home: m.is_home, division: null, note: m.note, draft: false, captain: null,
      players: rows.filter((r) => r.event_id === m.event_id)
        .map((r) => ({ position: r.lineup_position, name: r.player, ranking: null, number: null, status: r.status })),
    }));
  }
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4 print:gap-2">
      <div>
        <h1 className="page-title">{t("printTitle")}</h1>
        <p className="page-sub">{clubRow.name}{round && <> · {t(`category_${round.category}`)}{round.week && <> · {t("round", { n: round.week.replace(/^0+(?=\d)/, "") })}</>} · {day(round.from)}{round.to !== round.from && ` – ${day(round.to)}`}</>}</p>
      </div>
      <div className="flex flex-col gap-3 print:hidden">
        <TabBack href={`/club/${club}/interclub?tab=week${round ? `&round=${encodeURIComponent(round.key)}` : ""}`} label={t("title")} tab={null} />
        {manage && <p className="text-xs text-slate-500">{t("printHelp")}</p>}
        {sheets.length > 0 && <div><PrintButton label={t("print")} /></div>}
      </div>

      {sheets.length === 0 && <p className="card text-sm text-slate-600">{t(manage ? "noMatches" : "noPublished")}</p>}
      <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-2 print:gap-2">
        {sheets.map((m) => (
          <section key={m.id} className="card flex flex-col gap-1 text-sm break-inside-avoid print:border print:border-slate-400 print:p-2 print:shadow-none">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{m.team} – {m.opponent}</h2>
              {m.draft && <span className="chip shrink-0 text-xs">{t("draft")}</span>}
            </div>
            <div className="text-xs text-slate-600">
              {day(m.date)} {m.time ?? ""} · {m.is_home ? t("home") : t("away")}{m.division ? ` · ${m.division}` : ""}
            </div>
            {m.players.length ? (
              <table className="mt-1 w-full">
                <tbody>
                  {m.players.map((p) => (
                    <tr key={p.position} className="border-t border-slate-200">
                      <td className="w-6 py-0.5 text-slate-500">{p.position}.</td>
                      <td className={p.status === "no" ? "line-through" : ""}>{p.name}{p.ranking ? ` (${p.ranking})` : ""}</td>
                      <td className="text-right tabular-nums text-slate-600">{p.number}</td>
                      <td className="w-6 text-right">{p.status === "yes" ? "✓" : p.status === "no" ? "✗" : "…"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-slate-500">{t("noLineupYet")}</p>
            )}
            {m.captain && <p className="text-xs text-slate-600">{t("captain")}: {m.captain}</p>}
            {m.note && <p className="text-xs">{m.note}</p>}
          </section>
        ))}
      </div>
      {sheets.length > 0 && <p className="text-xs text-slate-500">{t("legend")}</p>}
    </div>
  );
}
