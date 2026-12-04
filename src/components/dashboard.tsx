import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Swipe } from "@/components/swipe";
import { seasonStart } from "@/lib/period";
import { scoreRows, winPct, type MatchStats, type WL } from "@/lib/match-stats";

// Personal dashboard on the home screen: a dark card with the key numbers and an
// evolution line, small counters, then the latest match or the groups.

type Series = { month: string; aspect: string; avg: number; count: number };
type PlayerDash = {
  report: {
    attendance: { now: Record<string, number>; before: Record<string, number> } | null;
    aspects: { aspect: string; avg: number | null; before: number | null; count: number }[];
    series: Series[];
  };
  results: boolean[];
  last_event: {
    id: string;
    name: string;
    date: string;
    kind: string;
    home_team: string | null;
    away_team: string | null;
    score: string | null;
    matches: { id: string; opponent_name: string | null; opponent_ranking: string | null; won: boolean | null; sets: string[] }[];
  } | null;
};
type StaffDash = {
  groups: number;
  players: number;
  trainings: { given: number; planned: number; cancelled: number; given_before: number };
  attendance: { now: number | null; before: number | null };
  rated: number;
  weeks: { week: string; pct: number }[];
  per_group: { id: string; name: string; pct: number | null; trainings: number }[];
  missing: { id: string; name: string; missed: number }[];
};

function Sparkline({ values, min, max, color = "#facc15" }: { values: number[]; min: number; max: number; color?: string }) {
  if (values.length < 2) return <div className="h-14" />;
  const W = 160, H = 56, P = 4;
  const x = (i: number) => P + (i * (W - 2 * P)) / (values.length - 1);
  const y = (v: number) => P + ((max - Math.min(max, Math.max(min, v))) * (H - 2 * P)) / (max - min || 1);
  const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const last = values.length - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-14 w-full" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx={x(last)} cy={y(values[last])} r="3.5" fill={color} />
    </svg>
  );
}

function Delta({ now, before, unit = "" }: { now: number | null; before: number | null; unit?: string }) {
  if (now == null || before == null) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return null;
  return (
    <span className={`text-sm font-semibold ${d > 0 ? "text-emerald-400" : "text-red-400"}`}>
      {d > 0 ? "▲" : "▼"}
      {Math.abs(d)}
      {unit}
    </span>
  );
}

function Counter({ value, label, tone }: { value: string; label: string; tone: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className={`text-2xl font-bold ${tone}`}>{value}</span>
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</span>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="font-mono text-xs uppercase tracking-wider text-slate-400">{children}</div>;
}

// Won/lost sets as small bars, from the player's point of view ("11-8" = won).
function SetBars({ sets }: { sets: string[] }) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {sets.map((s, i) => {
        const [a, b] = s.split("-").map(Number);
        return <span key={i} className={`inline-block h-4 w-1.5 rounded-sm ${a > b ? "bg-emerald-500" : "bg-red-400"}`} />;
      })}
    </span>
  );
}

// Second card (swipe): results per opponent ranking and against stronger/equal/weaker players.
function WinLoss({ label, x, max }: { label: string; x: WL; max: number }) {
  const lost = x.played - x.won;
  return (
    <li className="grid grid-cols-[3rem_1fr_4.5rem] items-center gap-2">
      <span className="font-mono text-sm font-bold">{label}</span>
      <span className="flex h-3 overflow-hidden rounded-full bg-slate-800">
        <span className="bg-emerald-500" style={{ width: `${(100 * x.won) / (max || 1)}%` }} />
        <span className="bg-red-500" style={{ width: `${(100 * lost) / (max || 1)}%` }} />
      </span>
      <span className="text-right text-sm tabular-nums">
        <span className="text-emerald-400">{x.won}</span>
        <span className="text-slate-500"> / </span>
        <span className="text-red-400">{lost}</span>
      </span>
    </li>
  );
}

const pctText = (x: WL | null | undefined) => {
  const p = winPct(x);
  return p == null ? "–" : `${p}%`;
};

function MatchStatsCard({ s, playerId, t }: { s: MatchStats; playerId: string; t: (key: string) => string }) {
  const max = Math.max(1, ...s.per_ranking.map((r) => r.played));
  const st = s.strength;
  return (
    <section className="flex h-full flex-col gap-3 overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg">
      <div className="flex items-baseline justify-between">
        <Label>{t("perRanking")}</Label>
        <span className="text-xs text-slate-400">
          <span className="text-emerald-400">{t("won")}</span> / <span className="text-red-400">{t("lost")}</span>
        </span>
      </div>
      {s.per_ranking.length ? (
        <ul className="flex flex-col gap-1.5">
          {s.per_ranking.slice(0, 8).map((r) => (
            <WinLoss key={r.ranking} label={r.ranking} x={r} max={max} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-400">{t("noMatches")}</p>
      )}
      {s.scores.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label>{t("setScores")}</Label>
          <div className="grid grid-cols-6 gap-1 text-center">
            {scoreRows(s)
              .slice(0, 6)
              .map((r) => (
                <div key={`${r.score}-${r.won}`} className={`rounded-md py-1 ${r.won ? "bg-emerald-500/15" : "bg-red-500/15"}`}>
                  <div className={`font-mono text-[11px] ${r.won ? "text-emerald-400" : "text-red-400"}`}>{r.score}</div>
                  <div className="text-lg font-bold tabular-nums">{r.count}</div>
                </div>
              ))}
          </div>
        </div>
      )}
      {st && (
        <div className="mt-auto grid grid-cols-3 border-t border-slate-700 pt-3">
          <Counter value={pctText(st.stronger)} label={t("vsStronger")} tone="text-amber-300" />
          <Counter value={pctText(st.equal)} label={t("vsEqual")} tone="text-white" />
          <Counter value={pctText(st.weaker)} label={t("vsWeaker")} tone="text-emerald-400" />
        </div>
      )}
      <Link href={`/players/${playerId}/stats`} className="text-sm font-medium text-amber-300 hover:underline">
        {t("allStats")} →
      </Link>
    </section>
  );
}

export async function PlayerDashboard({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const t = await getTranslations("dashboard");
  const tm = await getTranslations("matches");
  const format = await getFormatter();
  const today = new Date();
  const [{ data, error }, { data: player }, { data: statsData }] = await Promise.all([
    supabase.rpc("player_dashboard", { p_player: playerId }),
    supabase.from("player").select("first_name, ranking, club(name)").eq("id", playerId).maybeSingle(),
    supabase.rpc("player_match_stats", {
      p_player: playerId,
      p_from: seasonStart(today).toISOString().slice(0, 10),
      p_to: today.toISOString().slice(0, 10),
    }),
  ]);
  if (error || !data) return null;
  const stats = statsData as MatchStats | null;
  const d = data as PlayerDash;
  const club = player?.club as unknown as { name: string } | null;

  const att = d.report.attendance;
  const attended = (att?.now.present ?? 0) + (att?.now.late ?? 0);
  const attNow = att?.now.total ? Math.round((100 * attended) / att.now.total) : null;
  const attBefore = att?.before.total ? Math.round((100 * (att.before.present ?? 0)) / att.before.total) : null;
  const rated = d.report.aspects.filter((a) => a.avg != null);
  const avg = rated.length ? rated.reduce((s, a) => s + (a.avg ?? 0), 0) / rated.length : null;
  const ratedBefore = d.report.aspects.filter((a) => a.before != null);
  const avgBefore = ratedBefore.length ? ratedBefore.reduce((s, a) => s + (a.before ?? 0), 0) / ratedBefore.length : null;
  // Average of all stars per month for the evolution line.
  const months = [...new Set(d.report.series.map((s) => s.month))].sort();
  const line = months.map((m) => {
    const rows = d.report.series.filter((s) => s.month === m);
    const n = rows.reduce((s, r) => s + r.count, 0);
    return rows.reduce((s, r) => s + r.avg * r.count, 0) / (n || 1);
  });

  const won = d.results.filter(Boolean).length;
  const lost = d.results.length - won;
  let streak = 0;
  while (streak < d.results.length && d.results[streak] === d.results[0]) streak++;
  const ev = d.last_event;
  const evWon = ev?.matches.filter((m) => m.won).length ?? 0;
  const date = (v: string) => format.dateTime(new Date(v), { day: "numeric", month: "short" });

  return (
    <div className="flex flex-col gap-4">
      <Swipe labels={[t("overview"), t("perRanking")]}>
        <section className="h-full overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg">
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1 border-r border-slate-700 pr-4">
              <Label>{t("ranking")}</Label>
              <span className="text-5xl font-extrabold tracking-tight">{player?.ranking || "–"}</span>
              <span className="truncate text-sm text-slate-400">{club?.name}</span>
              <div className="mt-3">
                <Label>{t("attendance")}</Label>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-bold">{attNow == null ? "–" : `${attNow}%`}</span>
                  <Delta now={attNow} before={attBefore} unit="%" />
                </div>
                <span className="text-xs text-slate-400">{t("trainingsOf", { n: attended, total: att?.now.total ?? 0 })}</span>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <Label>{t("averageStars")}</Label>
              <div className="flex items-baseline gap-2">
                <span className="text-4xl font-bold">{avg == null ? "–" : avg.toFixed(1)}</span>
                <span className="text-amber-400">★</span>
                <Delta now={avg} before={avgBefore} />
              </div>
              <Sparkline values={line} min={1} max={5} />
              <span className="text-xs text-slate-400">{t("thisSeason")}</span>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-4 border-t border-slate-700 pt-4">
            <Counter value={String(won)} label={t("won")} tone="text-emerald-400" />
            <Counter value={String(lost)} label={t("lost")} tone="text-red-400" />
            <Counter value={d.results.length ? String(Math.round((100 * won) / d.results.length)) : "–"} label="%" tone="text-amber-300" />
            <Counter
              value={d.results.length ? `${d.results[0] ? t("winShort") : t("lossShort")}${streak}` : "–"}
              label={t("streak")}
              tone={d.results[0] ? "text-emerald-400" : "text-red-400"}
            />
          </div>
        </section>
        {stats && <MatchStatsCard s={stats} playerId={playerId} t={(k) => t(k as never)} />}
      </Swipe>

      {ev && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
              {t("lastMatch")} · {date(ev.date)}
            </h2>
            <Link href={`/matches/${ev.id}`} className="text-sm text-slate-600 hover:text-brand">
              {t("details")} →
            </Link>
          </div>
          <div className="card flex flex-col gap-3">
            {ev.home_team && ev.away_team ? (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-slate-100 pb-3">
                <span className="font-bold">{ev.home_team}</span>
                <span className="rounded-lg bg-slate-950 px-3 py-1 text-xl font-extrabold text-white">{ev.score || "–"}</span>
                <span className="text-right font-bold">{ev.away_team}</span>
              </div>
            ) : (
              <div className="border-b border-slate-100 pb-3 font-bold">
                {ev.name} <span className="text-sm font-normal text-slate-500">({tm(`kind.${ev.kind}`)})</span>
              </div>
            )}
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>{t("myGames")}</span>
              <span>{t("wonOf", { won: evWon, total: ev.matches.length })}</span>
            </div>
            <ul className="flex flex-col gap-2">
              {ev.matches.map((m) => (
                <li key={m.id} className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-xs font-bold text-white ${
                      m.won == null ? "bg-slate-300" : m.won ? "bg-emerald-600" : "bg-red-500"
                    }`}
                  >
                    {m.won == null ? "?" : m.won ? t("winShort") : t("lossShort")}
                  </span>
                  <span className="flex-1 truncate font-semibold">
                    {m.opponent_name || tm("unknownOpponent")} <span className="font-mono text-sm font-normal text-slate-500">{m.opponent_ranking}</span>
                  </span>
                  <SetBars sets={m.sets ?? []} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <Link href={`/players/${playerId}/report`} className="text-sm font-medium text-brand hover:underline">
        📊 {t("fullReport")}
      </Link>
    </div>
  );
}

export async function StaffDashboard({ supabase, clubId, title }: { supabase: SupabaseClient; clubId: string | null; title: string }) {
  const t = await getTranslations("dashboard");
  const { data, error } = await supabase.rpc("staff_dashboard", { p_club: clubId });
  if (error || !data) return null;
  const d = data as StaffDash;
  if (!d.groups) return null;
  const tr = d.trainings;

  return (
    <div className="flex flex-col gap-4">
      <section className="overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg">
        <Label>{title}</Label>
        <div className="mt-2 grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1 border-r border-slate-700 pr-4">
            <Label>{t("attendanceMonth")}</Label>
            <div className="flex items-baseline gap-2">
              <span className="text-5xl font-extrabold tracking-tight">{d.attendance.now == null ? "–" : `${d.attendance.now}%`}</span>
              <Delta now={d.attendance.now} before={d.attendance.before} unit="%" />
            </div>
            <span className="text-xs text-slate-400">{t("vsLastMonth")}</span>
          </div>
          <div className="flex flex-col gap-1">
            <Label>{t("perWeek")}</Label>
            <Sparkline values={d.weeks.map((w) => w.pct)} min={0} max={100} />
            <span className="text-xs text-slate-400">{t("last12Weeks")}</span>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-4 border-t border-slate-700 pt-4">
          <Counter value={String(d.groups)} label={t("groups")} tone="text-white" />
          <Counter value={String(d.players)} label={t("players")} tone="text-white" />
          <Counter value={String(tr.given)} label={t("given")} tone="text-emerald-400" />
          <Counter value={tr.given ? `${d.rated}/${tr.given}` : "–"} label={t("rated")} tone="text-amber-300" />
        </div>
      </section>

      {d.per_group.length > 1 && (
        <section className="card flex flex-col gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">{t("perGroup")}</h2>
          <ul className="flex flex-col gap-2">
            {d.per_group.map((g) => (
              <li key={g.id} className="grid grid-cols-[1fr_6rem_3rem] items-center gap-2 text-sm">
                <Link href={`/groups/${g.id}`} className="truncate font-medium hover:text-brand">
                  {g.name}
                </Link>
                <span className="h-2 rounded-full bg-slate-100">
                  <span className="block h-2 rounded-full bg-brand" style={{ width: `${g.pct ?? 0}%` }} />
                </span>
                <span className="text-right font-semibold">{g.pct == null ? "–" : `${g.pct}%`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.missing.length > 0 && (
        <section className="card flex flex-col gap-1">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">{t("oftenMissing")}</h2>
          <ul className="text-sm">
            {d.missing.map((p) => (
              <li key={p.id}>
                <Link href={`/players/${p.id}`} className="hover:text-brand">
                  {p.name}
                </Link>{" "}
                <span className="text-slate-500">· {t("missedTimes", { n: p.missed })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
