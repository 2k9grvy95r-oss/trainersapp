import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";

// ELO points of TabT through time. The nightly import adds a point only when the number changed.
export async function PointsHistory({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase.from("player_points").select("measured_on, points").eq("player_id", playerId)
    .order("measured_on", { ascending: false }).limit(200);
  const rows = ((data ?? []) as { measured_on: string; points: number }[]).reverse();
  if (!rows.length) return null;
  const t = await getTranslations("competitionExtra");
  const format = await getFormatter();
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric" });
  const first = rows[0];
  const last = rows[rows.length - 1];
  const delta = last.points - first.points;

  const W = 320;
  const H = 130;
  const left = 36;
  const right = 12;
  const top = 12;
  const bottom = 22;
  const values = rows.map((r) => r.points);
  const lo = Math.min(...values) - 5;
  const hi = Math.max(...values) + 5;
  const time = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const span = Math.max(1, time(last.measured_on) - time(first.measured_on));
  const x = (d: string) => left + ((time(d) - time(first.measured_on)) * (W - left - right)) / span;
  const y = (v: number) => top + ((hi - v) * (H - top - bottom)) / (hi - lo);
  const line = rows.map((r, i) => `${i ? "L" : "M"}${x(r.measured_on).toFixed(1)},${y(r.points).toFixed(1)}`).join(" ");

  return (
    <section className="card flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">{t("elo")}</h2>
        <span className="text-lg font-black">{last.points}</span>
      </div>
      {rows.length > 1 ? (
        <>
          <p className={`text-sm font-semibold ${delta > 0 ? "text-emerald-700" : delta < 0 ? "text-red-700" : "text-slate-500"}`}>
            {t("eloSince", { delta: `${delta > 0 ? "+" : ""}${delta}`, date: day(first.measured_on) })}
          </p>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${t("elo")}: ${day(first.measured_on)} ${first.points}, ${day(last.measured_on)} ${last.points}`}>
            {[Math.max(...values), Math.min(...values)].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
              <g key={v}>
                <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} className="stroke-slate-200" strokeWidth="1" />
                <text x={left - 5} y={y(v) + 3.5} textAnchor="end" className="fill-slate-500 text-[10px]">{v}</text>
              </g>
            ))}
            <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="text-brand" />
            <circle cx={x(last.measured_on)} cy={y(last.points)} r="4" className="fill-brand" />
            <text x={left} y={H - 5} className="fill-slate-500 text-[10px]">{day(first.measured_on)}</text>
            <text x={W - right} y={H - 5} textAnchor="end" className="fill-slate-500 text-[10px]">{day(last.measured_on)}</text>
          </svg>
        </>
      ) : (
        <p className="text-sm text-slate-600">{t("eloFirst", { date: day(last.measured_on) })}</p>
      )}
      <p className="text-xs text-slate-500">{t("eloHelp")}</p>
    </section>
  );
}
