import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

type Game = {
  date: string;
  kind: string;
  label: string | null;
  won: boolean | null;
  sets: string[] | null;
  set_score: string | null;
  opponent_ranking: string | null;
  match_id: string | null;
  event_id: string | null;
  notes: { kind: string; text: string }[] | null;
};
type H2H = { opponent: string | null; ranking: string | null; opponent_player: string | null; played: number; won: number; games: Game[] };

// Head-to-head: every game of this player against one opponent, newest first, with the coach's notes.
export default async function HeadToHeadPage({ params }: PageProps<"/players/[id]/h2h/[member]">) {
  const { id, member } = await params;
  const opponent = decodeURIComponent(member);
  const t = await getTranslations("h2h");
  const tm = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: player } = await supabase.from("player").select("id, first_name, last_name, ranking").eq("id", id).maybeSingle();
  if (!player) notFound();
  const { data } = await supabase.rpc("head_to_head", { p_player: id, p_opponent: opponent });
  const h = data as H2H | null;
  if (!h || !h.played) notFound();
  const lost = h.played - h.won;
  const last = h.games[0];
  const sets = h.games.reduce(
    (acc, g) => {
      const parts = g.sets?.length ? g.sets : null;
      if (parts) {
        for (const s of parts) {
          const [a, b] = s.split("-").map(Number);
          if (a > b) acc.won += 1;
          else if (b > a) acc.lost += 1;
        }
      } else if (g.set_score) {
        const [a, b] = g.set_score.split("-").map(Number);
        acc.won += a || 0;
        acc.lost += b || 0;
      }
      return acc;
    },
    { won: 0, lost: 0 },
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/players/${id}/h2h`} className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <h1 className="page-title">
          {player.first_name} {t("vs")} {h.opponent ?? t("unknown")}
        </h1>
        <p className="page-sub">
          {player.ranking} {t("vs")} {h.ranking}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="card py-3">
          <div className="text-2xl font-black text-emerald-700">{h.won}</div>
          <div className="text-xs text-slate-500">{t("won")}</div>
        </div>
        <div className="card py-3">
          <div className="text-2xl font-black text-red-700">{lost}</div>
          <div className="text-xs text-slate-500">{t("lost")}</div>
        </div>
        <div className="card py-3">
          <div className="text-2xl font-black">
            {sets.won}-{sets.lost}
          </div>
          <div className="text-xs text-slate-500">{t("sets")}</div>
        </div>
      </div>
      {last && (
        <p className="text-sm text-slate-600">
          {t("lastResult", { date: format.dateTime(new Date(last.date), { dateStyle: "medium" }), result: last.won ? t("win") : last.won === false ? t("loss") : "–" })}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {h.games.map((g, i) => (
          <li key={i} className="card flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {g.won ? "✅" : g.won === false ? "❌" : "•"} {format.dateTime(new Date(g.date), { dateStyle: "medium" })}
              </span>
              <span className="text-xs text-slate-500">{tm(`kind.${g.kind}`)}</span>
            </div>
            {g.label && <span className="text-sm text-slate-600">{g.label}</span>}
            <span className="font-mono text-sm">{g.sets?.length ? g.sets.join("  ") : g.set_score ?? ""}</span>
            {(g.notes ?? []).map((n, j) => (
              <p key={j} className="rounded-lg bg-slate-50 px-2 py-1 text-sm text-slate-700">
                💬 {n.text}
              </p>
            ))}
            {g.event_id && (
              <Link href={`/matches/${g.event_id}`} className="text-xs text-brand hover:underline">
                {t("openMatch")}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">{t("source")}</p>
    </div>
  );
}
