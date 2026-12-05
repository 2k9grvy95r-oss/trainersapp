import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { scoreRows, winPct, type MatchStats, type WL } from "@/lib/match-stats";
import { PeriodForm } from "@/components/period-form";
import { rankingGroupLabel } from "@/lib/countries";

function Row({ label, x, max, sub }: { label: React.ReactNode; x: WL; max: number; sub?: string }) {
  const lost = x.played - x.won;
  const p = winPct(x);
  return (
    <li className="grid grid-cols-[6rem_1fr_5rem_3rem] items-center gap-2 text-sm">
      <span className="truncate font-medium">{label}</span>
      <span className="flex h-3 overflow-hidden rounded-full bg-slate-100">
        <span className="bg-emerald-500" style={{ width: `${(100 * x.won) / (max || 1)}%` }} />
        <span className="bg-red-400" style={{ width: `${(100 * lost) / (max || 1)}%` }} />
      </span>
      <span className="text-right tabular-nums">
        <span className="text-emerald-700">{x.won}</span> / <span className="text-red-700">{lost}</span>
        {sub && <span className="block text-[10px] text-slate-500">{sub}</span>}
      </span>
      <span className="text-right font-semibold tabular-nums">{p == null ? "–" : `${p}%`}</span>
    </li>
  );
}

// Full match statistics of one player: per opponent ranking, stronger/equal/weaker,
// home and away, per kind and month, sets, deciding sets, best wins and frequent opponents.
export default async function PlayerStatsPage({ params, searchParams }: PageProps<"/players/[id]/stats">) {
  const { id } = await params;
  const period = readPeriod(await searchParams);
  const t = await getTranslations("matchStats");
  const tm = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const { data: player } = await supabase.from("player").select("id, first_name, last_name, ranking").eq("id", id).maybeSingle();
  if (!player) notFound();
  const { data, error } = await supabase.rpc("player_match_stats", { p_player: id, p_from: period.from, p_to: period.to });
  if (error || !data) notFound();
  const s = data as MatchStats;
  const lost = s.played - s.won;
  const maxRank = Math.max(1, ...s.per_ranking.map((r) => r.played));
  const maxMonth = Math.max(1, ...s.per_month.map((r) => r.played));
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const pctOr = (x: WL | null | undefined) => {
    const p = winPct(x);
    return p == null ? "–" : `${p}%`;
  };
  const setPct = s.sets_won + s.sets_lost ? Math.round((100 * s.sets_won) / (s.sets_won + s.sets_lost)) : null;
  const tiles: [string, string, string][] = [
    [t("matches"), String(s.played), t("wonLost", { won: s.won, lost })],
    [t("winPct"), pctOr(s), s.own_ranking ? t("ownRanking", { ranking: s.own_ranking }) : ""],
    [t("sets"), setPct == null ? "–" : `${setPct}%`, t("setsLine", { won: s.sets_won, lost: s.sets_lost })],
    [t("deciding"), pctOr(s.deciding), t("decidingLine", { won: s.deciding.won, played: s.deciding.played })],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/players/${id}`} className="text-sm text-brand hover:underline">
          ← {player.first_name} {player.last_name}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">
          {date(s.period.from)} – {date(s.period.to)}
        </p>
      </div>
      <PeriodForm period={period} />

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
            {sub && <div className="text-xs text-slate-500">{sub}</div>}
          </div>
        ))}
      </section>

      {!s.played && <p className="card text-sm text-slate-600">{t("none")}</p>}

      {s.scores.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("scores")}</h2>
          <div className="grid grid-cols-2 gap-4">
            {[true, false].map((won) => {
              const rows = scoreRows(s).filter((r) => r.won === won);
              const max = Math.max(1, ...scoreRows(s).map((r) => r.count));
              return (
                <ul key={String(won)} className="flex flex-col gap-1.5">
                  <li className={`text-xs font-bold uppercase ${won ? "text-emerald-700" : "text-red-700"}`}>{won ? t("wonWith") : t("lostWith")}</li>
                  {rows.map((r) => (
                    <li key={r.score} className="grid grid-cols-[2.5rem_1fr_2rem] items-center gap-2 text-sm">
                      <span className="font-mono font-semibold">{r.score}</span>
                      <span className="h-3 rounded-full bg-slate-100">
                        <span className={`block h-3 rounded-full ${won ? "bg-emerald-500" : "bg-red-400"}`} style={{ width: `${(100 * r.count) / max}%` }} />
                      </span>
                      <span className="text-right font-semibold tabular-nums">{r.count}</span>
                    </li>
                  ))}
                </ul>
              );
            })}
          </div>
        </section>
      )}

      {s.per_ranking.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("perRanking")}</h2>
          <ul className="flex flex-col gap-1.5">
            {s.per_ranking.map((r) => (
              <Row key={r.ranking} label={<span className="font-mono">{rankingGroupLabel(r.ranking)}</span>} x={r} max={maxRank} />
            ))}
          </ul>
        </section>
      )}

      {s.strength && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("strength")}</h2>
          <ul className="flex flex-col gap-1.5">
            {(["stronger", "equal", "weaker"] as const).map((k) => (
              <Row key={k} label={t(k)} x={s.strength![k]} max={Math.max(1, s.strength!.stronger.played, s.strength!.equal.played, s.strength!.weaker.played)} />
            ))}
          </ul>
          <p className="text-xs text-slate-500">{t("strengthHelp", { ranking: s.own_ranking ?? "–" })}</p>
        </section>
      )}

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2">
        {s.home_away && s.home_away.home.played + s.home_away.away.played > 0 && (
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("homeAway")}</h2>
            <ul className="flex flex-col gap-1.5">
              <Row label={t("home")} x={s.home_away.home} max={Math.max(s.home_away.home.played, s.home_away.away.played)} />
              <Row label={t("away")} x={s.home_away.away} max={Math.max(s.home_away.home.played, s.home_away.away.played)} />
            </ul>
          </section>
        )}
        {s.per_kind.length > 0 && (
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("perKind")}</h2>
            <ul className="flex flex-col gap-1.5">
              {s.per_kind.map((k) => (
                <Row key={k.kind} label={tm(`kind.${k.kind}`)} x={k} max={Math.max(1, ...s.per_kind.map((x) => x.played))} />
              ))}
            </ul>
          </section>
        )}
      </div>

      {s.per_month.length > 1 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("perMonth")}</h2>
          <ul className="flex flex-col gap-1.5">
            {s.per_month.map((m) => (
              <Row key={m.month} label={format.dateTime(new Date(m.month), { month: "short", year: "2-digit" })} x={m} max={maxMonth} />
            ))}
          </ul>
        </section>
      )}

      {s.sets_won + s.sets_lost > 0 && (
        <section className="card flex flex-col gap-1 text-sm">
          <h2 className="font-semibold">{t("setsTitle")}</h2>
          <p>{t("setsLine", { won: s.sets_won, lost: s.sets_lost })}</p>
          <p>{t("closeLine", { won: s.close_won, total: s.close_sets })}</p>
          <p>{t("decidingLine", { won: s.deciding.won, played: s.deciding.played })}</p>
        </section>
      )}

      {s.best_wins.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("bestWins")}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {s.best_wins.map((w, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/matches/${w.event_id}`} className="hover:text-brand">
                  ✅ {w.opponent || tm("unknownOpponent")} <span className="font-mono text-slate-500">{w.ranking}</span>
                </Link>
                <span className="text-slate-500">
                  {w.sets?.join(" ")} · {date(w.date)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.opponents.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("opponents")}</h2>
          <ul className="flex flex-col gap-1.5">
            {s.opponents.map((o) => (
              <Row
                key={o.opponent}
                label={
                  <>
                    {o.opponent} <span className="font-mono text-xs text-slate-500">{o.ranking}</span>
                  </>
                }
                x={o}
                max={Math.max(1, ...s.opponents.map((x) => x.played))}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
