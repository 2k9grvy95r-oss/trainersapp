import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { MATCH_ASPECTS } from "@/lib/matches";
import { PERIODS, readPeriod } from "@/lib/period";
import { exerciseLabel } from "@/lib/exercises";
import { ReportPrintButton } from "@/components/report-print-button";
import { logReportPrint } from "./actions";

type Count = Record<string, number>;
type Report = {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  attendance: { now: Count; before: Count } | null;
  absences: { reason: string; count: number; days: number }[];
  aspects: { aspect: string; avg: number | null; before: number | null; count: number }[];
  series: { month: string; aspect: string; avg: number; count: number }[];
  exercises: { id: string; number: number | null; variant: string | null; title: string | null; avg: number; count: number }[];
  themes: { code: string; name_nl: string; name_fr: string | null; name_en: string | null; avg: number; count: number }[];
  matches: { kind: string; played: number; won: number; events: number; played_before: number; won_before: number }[];
  events: { event_id: string; name: string; date: string; kind: string; avg: number | null; went_well: string | null; work_points: string | null }[];
  work_points: { text: string; day: string; source: string }[];
  injuries: { kind: string; start_date: string; expected_return: string | null; status: string }[];
};

// One colour per aspect, the same in every report.
const COLORS: Record<string, string> = {
  technique: "#0f766e",
  tactics: "#7c3aed",
  physical: "#2563eb",
  mental: "#d97706",
  behaviour: "#db2777",
};

const pct = (part: number, total: number) => (total ? Math.round((100 * part) / total) : null);

function Delta({ now, before, unit = "" }: { now: number | null; before: number | null; unit?: string }) {
  if (now == null || before == null) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return <span className="text-xs text-slate-500">= </span>;
  return (
    <span className={`text-xs font-semibold ${d > 0 ? "text-emerald-700" : "text-red-700"}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d)}
      {unit}
    </span>
  );
}

function Tile({ label, value, sub, children }: { label: string; value: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 break-inside-avoid">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-bold">{value}</span>
        {children}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

// Monthly average per aspect (1–5 stars) as lines.
function EvolutionChart({ series, label, months }: { series: Report["series"]; label: (a: string) => string; months: (m: string) => string }) {
  const ms = [...new Set(series.map((s) => s.month))].sort();
  if (!ms.length) return null;
  const W = 600, H = 200, L = 28, R = 12, T = 10, B = 26;
  const x = (i: number) => (ms.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (ms.length - 1));
  const y = (v: number) => T + ((5 - v) * (H - T - B)) / 4;
  const aspects = MATCH_ASPECTS.filter((a) => series.some((s) => s.aspect === a));
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={aspects.map(label).join(", ")}>
        {[1, 2, 3, 4, 5].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
            <text x={L - 8} y={y(v) + 4} fontSize="11" textAnchor="end" fill="#64748b">
              {v}
            </text>
          </g>
        ))}
        {ms.map((m, i) => (
          <text key={m} x={x(i)} y={H - 8} fontSize="11" textAnchor="middle" fill="#64748b">
            {months(m)}
          </text>
        ))}
        {aspects.map((a) => {
          const pts = ms
            .map((m, i) => {
              const s = series.find((r) => r.month === m && r.aspect === a);
              return s ? { x: x(i), y: y(s.avg), v: s.avg } : null;
            })
            .filter((p): p is { x: number; y: number; v: number } => p !== null);
          return (
            <g key={a}>
              {pts.length > 1 && <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={COLORS[a]} strokeWidth="2.5" />}
              {pts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r="3.5" fill={COLORS[a]}>
                  <title>{`${label(a)}: ${p.v.toFixed(1)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap gap-3 text-xs">
        {aspects.map((a) => (
          <span key={a} className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[a] }} />
            {label(a)}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

// Spelersrapport: one report for player, parents, trainers and coaches. What is in it
// depends on the database rules (visibility ticks, parental consents, health data).
export default async function PlayerReportPage({ params, searchParams }: PageProps<"/players/[id]/report">) {
  const { id } = await params;
  const sp = await searchParams;
  const period = readPeriod(sp);
  const t = await getTranslations("report");
  const tm = await getTranslations("matches");
  const te = await getTranslations("evaluate");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const { data: player } = await supabase
    .from("player")
    .select("id, first_name, last_name, ranking, club(name)")
    .eq("id", id)
    .maybeSingle();
  if (!player) notFound();
  const [{ data, error }, { data: access }, { data: me }] = await Promise.all([
    supabase.rpc("player_report", { p_player: id, p_from: period.from, p_to: period.to }),
    supabase.rpc("player_access", { p_player: id }),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  // Regional staff see the names in a group report, but a player's own report only with consent.
  if (error?.code === "42501") return <p className="card text-sm text-slate-700">{t("notVisible")}</p>;
  if (error || !data) notFound();
  if (access === "staff") await supabase.rpc("log_view", { p_action: "VIEW_REPORT", p_player: id });
  const r = data as Report;
  const club = player.club as unknown as { name: string } | null;

  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const months = (m: string) => format.dateTime(new Date(`${m}-01`), { month: "short", year: "2-digit" });
  const aspectLabel = (a: string) => tm(`aspect.${a}`);
  const themeName = (th: Report["themes"][number]) => (locale === "fr" ? th.name_fr : locale === "en" ? th.name_en : th.name_nl) || th.name_nl;

  const now = r.attendance?.now ?? {};
  const before = r.attendance?.before ?? {};
  const attended = (now.present ?? 0) + (now.late ?? 0);
  const attNow = pct(attended, now.total ?? 0);
  const attBefore = pct(before.present ?? 0, before.total ?? 0);
  const played = r.matches.reduce((s, m) => s + m.played, 0);
  const won = r.matches.reduce((s, m) => s + m.won, 0);
  const playedBefore = r.matches.reduce((s, m) => s + m.played_before, 0);
  const wonBefore = r.matches.reduce((s, m) => s + m.won_before, 0);
  const rated = r.aspects.filter((a) => a.avg != null);
  const avgAll = rated.length ? rated.reduce((s, a) => s + (a.avg ?? 0), 0) / rated.length : null;
  const beforeRated = r.aspects.filter((a) => a.before != null);
  const avgBefore = beforeRated.length ? beforeRated.reduce((s, a) => s + (a.before ?? 0), 0) / beforeRated.length : null;
  const best = r.exercises.slice(0, 5);
  const weakest = [...r.exercises].reverse().filter((e) => !best.includes(e)).slice(0, 5);

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/players/${id}`} className="text-sm text-brand hover:underline print:hidden">
            ← {player.first_name} {player.last_name}
          </Link>
          <h1 className="page-title">
            {t("title")}: {player.first_name} {player.last_name}
          </h1>
          <p className="text-sm text-slate-600">
            {[club?.name, player.ranking].filter(Boolean).join(" · ")} · {date(r.period.from)} – {date(r.period.to)}
          </p>
        </div>
        <ReportPrintButton log={logReportPrint.bind(null, id)} label={t("pdf")} />
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-2 print:hidden">
        <label className="flex flex-col text-xs text-slate-600">
          {t("period")}
          <select name="p" defaultValue={period.key} className="input">
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`periods.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {t("from")}
          <input type="date" name="from" defaultValue={period.from} className="input" />
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {t("to")}
          <input type="date" name="to" defaultValue={period.to} className="input" />
        </label>
        <button className="btn-secondary">{t("show")}</button>
        <p className="w-full text-xs text-slate-500">{t("periodHelp", { from: date(r.period.prev_from), to: date(r.period.prev_to) })}</p>
      </form>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label={t("attendance")} value={attNow == null ? "–" : `${attNow}%`} sub={t("trainingsCount", { n: attended, total: now.total ?? 0 })}>
          <Delta now={attNow} before={attBefore} unit="%" />
        </Tile>
        <Tile label={t("averageStars")} value={avgAll == null ? "–" : `${avgAll.toFixed(1)} ★`}>
          <Delta now={avgAll} before={avgBefore} />
        </Tile>
        <Tile label={t("matchesWon")} value={played ? `${won}/${played}` : "–"} sub={played ? `${pct(won, played)}%` : undefined}>
          <Delta now={pct(won, played)} before={playedBefore ? pct(wonBefore, playedBefore) : null} unit="%" />
        </Tile>
        <Tile label={t("missed")} value={String((now.absent ?? 0) + (now.excused ?? 0) + (now.injured ?? 0))} sub={t("missedSub", { excused: now.excused ?? 0, injured: now.injured ?? 0 })} />
      </section>

      <section className="card flex flex-col gap-3 break-inside-avoid">
        <h2 className="font-semibold">{t("aspects")}</h2>
        {r.aspects.length ? (
          <>
            <ul className="flex flex-col gap-2">
              {MATCH_ASPECTS.map((a) => r.aspects.find((x) => x.aspect === a))
                .filter((a): a is Report["aspects"][number] => !!a)
                .map((a) => (
                  <li key={a.aspect} className="grid grid-cols-[7rem_1fr_auto] items-center gap-2 text-sm">
                    <span>{aspectLabel(a.aspect)}</span>
                    <span className="h-2.5 rounded-full bg-slate-100">
                      <span className="block h-2.5 rounded-full" style={{ width: `${((a.avg ?? 0) / 5) * 100}%`, background: COLORS[a.aspect] }} />
                    </span>
                    <span className="flex w-24 items-baseline justify-end gap-1">
                      <strong>{a.avg == null ? "–" : a.avg.toFixed(1)}</strong>
                      <Delta now={a.avg} before={a.before} />
                    </span>
                  </li>
                ))}
            </ul>
            <EvolutionChart series={r.series} label={aspectLabel} months={months} />
          </>
        ) : (
          <p className="text-sm text-slate-600">{t("noRatings")}</p>
        )}
      </section>

      {(r.exercises.length > 0 || r.themes.length > 0) && (
        <section className="card grid gap-4 break-inside-avoid grid-cols-1 sm:grid-cols-2">
          <div>
            <h2 className="font-semibold">{t("bestExercises")}</h2>
            <ul className="text-sm">
              {best.map((e) => (
                <li key={e.id}>
                  {exerciseLabel(e)} {e.title ? `· ${e.title}` : ""} — {e.avg.toFixed(1)} ★
                </li>
              ))}
            </ul>
            {weakest.length > 0 && (
              <>
                <h2 className="mt-3 font-semibold">{t("weakestExercises")}</h2>
                <ul className="text-sm">
                  {weakest.map((e) => (
                    <li key={e.id}>
                      {exerciseLabel(e)} {e.title ? `· ${e.title}` : ""} — {e.avg.toFixed(1)} ★
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          {r.themes.length > 0 && (
            <div>
              <h2 className="font-semibold">{t("themes")}</h2>
              <ul className="text-sm">
                {r.themes.slice(0, 8).map((th) => (
                  <li key={th.code}>
                    {themeName(th)} — {th.avg.toFixed(1)} ★ <span className="text-xs text-slate-500">({th.count})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("matches")}</h2>
        {r.matches.length ? (
          <ul className="text-sm">
            {r.matches.map((m) => (
              <li key={m.kind}>
                {tm(`kind.${m.kind}`)}: {t("matchLine", { won: m.won, played: m.played, events: m.events })}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noMatches")}</p>
        )}
        {r.events.length > 0 && (
          <ul className="flex flex-col gap-1 border-t border-slate-100 pt-2 text-sm">
            {r.events.map((e) => (
              <li key={e.event_id}>
                <strong>{e.name}</strong> ({tm(`kind.${e.kind}`)}, {date(e.date)}){e.avg != null ? ` — ${e.avg.toFixed(1)} ★` : ""}
                {e.went_well && <div className="text-slate-700">👍 {e.went_well}</div>}
                {e.work_points && <div className="text-slate-700">🎯 {e.work_points}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {r.work_points.length > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{t("workPoints")}</h2>
          <ul className="text-sm">
            {r.work_points.map((w, i) => (
              <li key={i}>
                🎯 {w.text} <span className="text-xs text-slate-500">({date(w.day)})</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("absences")}</h2>
        {r.absences.length ? (
          <ul className="text-sm">
            {r.absences.map((a) => (
              <li key={a.reason}>
                {te(`reason.${a.reason}`)}: {t("absenceLine", { count: a.count, days: a.days })}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noAbsences")}</p>
        )}
        {r.injuries.length > 0 && (
          <ul className="border-t border-slate-100 pt-2 text-sm">
            {r.injuries.map((i, n) => (
              <li key={n}>
                🩹 {i.kind} · {date(i.start_date)}
                {i.expected_return ? ` → ${date(i.expected_return)}` : ""} · {t(`injury.${i.status}`)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-xs text-slate-500">
        {t("footer", { name: me?.full_name || me?.email || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}
