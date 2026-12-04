import { getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";

// Strength of a ranking: A = 0 (strongest) ... E6 = 46, NG = 50 on the chart.
function value(r: string) {
  const x = r.trim().toUpperCase();
  if (x === "NG" || x === "NC") return 50;
  if (x.startsWith("A")) return 0;
  const m = x.match(/^([B-E])(\d)$/);
  return m ? (m[1].charCodeAt(0) - 65) * 10 + Number(m[2]) : null;
}

// TabT season number → "2025-26" (season 26 runs from summer 2025 to summer 2026).
const seasonLabel = (s: number) => `${1999 + s}-${String(s).padStart(2, "0")}`;

// Ranking per season as a line: higher on the chart = stronger.
export async function RankingHistory({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase
    .from("player_ranking")
    .select("season, ranking, first_seen")
    .eq("player_id", playerId)
    .order("season")
    .order("first_seen");
  const rows = (data ?? []) as { season: number; ranking: string; first_seen: string }[];
  // Last known ranking per season.
  const bySeason = new Map<number, string>();
  for (const r of rows) bySeason.set(r.season, r.ranking);
  const points = [...bySeason.entries()]
    .map(([season, ranking]) => ({ season, ranking, v: value(ranking) }))
    .filter((p): p is { season: number; ranking: string; v: number } => p.v != null);
  if (!points.length) return null;
  const t = await getTranslations("rankingHistory");

  const W = 320;
  const H = 140;
  const pad = 28;
  const vs = points.map((p) => p.v);
  const lo = Math.max(0, Math.min(...vs) - 3);
  const hi = Math.min(50, Math.max(...vs) + 3);
  const x = (i: number) => (points.length === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (points.length - 1));
  const y = (v: number) => pad / 2 + ((v - lo) * (H - pad - pad / 2)) / Math.max(1, hi - lo);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const first = points[0];
  const last = points[points.length - 1];
  const delta = first.v - last.v;

  return (
    <section className="card flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">{t("title")}</h2>
        {points.length > 1 && (
          <span className={`text-sm font-semibold ${delta > 0 ? "text-emerald-700" : delta < 0 ? "text-red-700" : "text-slate-500"}`}>
            {delta > 0 ? t("up", { n: delta }) : delta < 0 ? t("down", { n: -delta }) : t("same")}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={points.map((p) => `${seasonLabel(p.season)}: ${p.ranking}`).join(", ")}>
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-brand" />
        {points.map((p, i) => (
          <g key={p.season}>
            <circle cx={x(i)} cy={y(p.v)} r="4" className="fill-brand" />
            <text x={x(i)} y={y(p.v) - 8} textAnchor="middle" className="fill-slate-800 text-[11px] font-bold">
              {p.ranking}
            </text>
            <text x={x(i)} y={H - 6} textAnchor="middle" className="fill-slate-500 text-[10px]">
              {seasonLabel(p.season)}
            </text>
          </g>
        ))}
      </svg>
      <p className="text-xs text-slate-500">{t("help")}</p>
    </section>
  );
}
