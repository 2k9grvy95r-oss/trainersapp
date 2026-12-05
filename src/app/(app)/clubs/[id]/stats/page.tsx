import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { PeriodForm } from "@/components/period-form";
import { countryName, flag, rankingGroupLabel } from "@/lib/countries";
import { pctOf, type ClubStats, type StatsPart } from "@/lib/club-stats";

type Bar = { label: React.ReactNode; value: number; max: number; right?: React.ReactNode; me?: boolean; tone?: "brand" | "won" | "lost" };

function Bars({ rows }: { rows: Bar[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r, i) => (
        <li key={i} className={`grid grid-cols-[7rem_1fr_4.5rem] items-center gap-2 text-sm ${r.me ? "rounded bg-amber-50 font-semibold" : ""}`}>
          <span className="truncate">{r.label}</span>
          <span className="h-3 rounded-full bg-slate-100">
            <span
              className={`block h-3 rounded-full ${r.tone === "won" ? "bg-emerald-500" : r.tone === "lost" ? "bg-red-400" : "bg-brand"}`}
              style={{ width: `${(100 * r.value) / (r.max || 1)}%` }}
            />
          </span>
          <span className="text-right tabular-nums">{r.right ?? r.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Tiles({ items }: { items: [string, string, string?][] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([label, value, sub]) => (
        <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">{label}</div>
          <span className="text-2xl font-bold">{value}</span>
          {sub && <div className="text-xs text-slate-500">{sub}</div>}
        </div>
      ))}
    </div>
  );
}

function Block({ part, title, excel, children }: { part: StatsPart; title: string; excel: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <section id={part} className="card flex scroll-mt-20 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{title}</h2>
        <a href={excel.href} className="text-xs text-brand hover:underline">
          ⬇ {excel.label}
        </a>
      </div>
      {children}
    </section>
  );
}

function Sub({ children }: { children: React.ReactNode }) {
  return <h3 className="text-sm font-semibold text-slate-700">{children}</h3>;
}

// All statistics of one club. The database filters names per role: staff see everything,
// a trainer names in the own groups, a coach names in matches, regional roles only totals,
// players and parents totals plus ranked lists (minors only with parental consent).
export default async function ClubStatsPage({ params, searchParams }: PageProps<"/clubs/[id]/stats">) {
  const { id } = await params;
  const period = readPeriod(await searchParams);
  const t = await getTranslations("clubStats");
  const tms = await getTranslations("matchStats");
  const tm = await getTranslations("matches");
  const tt = await getTranslations("tags");
  const locale = await getLocale();
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const { data, error } = await supabase.rpc("club_statistics", { p_club: id, p_from: period.from, p_to: period.to });
  if (error || !data) notFound();
  const s = data as ClubStats;
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const pct = (v: number | null | undefined) => (v == null ? "–" : `${v}%`);
  const star = (v: number | null | undefined) => (v == null ? "–" : `★ ${Number(v).toFixed(1)}`);
  const qs = `p=${period.key}&from=${period.from}&to=${period.to}`;
  const excel = (part: StatsPart) => ({ href: `/clubs/${id}/stats/export?part=${part}&${qs}`, label: t("excel") });
  const me = <span className="ml-1 rounded bg-amber-200 px-1 text-[10px] font-bold uppercase">{t("me")}</span>;
  const themeName = (x: ClubStats["training"]["themes"][number]) => (locale === "fr" ? x.name_fr : locale === "en" ? x.name_en : null) || x.name_nl;

  const m = s.members;
  const tr = s.training;
  const ic = s.interclub;
  const to = s.tournaments;
  const rk = s.rankings;
  const dv = s.development;
  const maxAge = Math.max(1, ...m.ages.map((a) => a.count));
  const maxLetter = Math.max(1, ...m.rankings.map((a) => a.count));
  const maxTheme = Math.max(1, ...tr.themes.map((x) => x.minutes));
  const maxScore = Math.max(1, ...ic.scores.map((x) => x.count));
  const maxOpp = Math.max(1, ...ic.per_ranking.map((x) => x.played));
  const maxDist = Math.max(1, ...rk.distribution.flatMap((x) => [x.now, x.before]));
  const blocks: [StatsPart, string][] = [
    ["members", t("members")],
    ["training", t("training")],
    ["interclub", t("interclub")],
    ["tournaments", t("tournaments")],
    ["rankings", t("rankings")],
    ["development", t("development")],
    ...(s.trainers ? ([["trainers", t("trainers")]] as [StatsPart, string][]) : []),
    ["live", t("live")],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="hero">
        <h1 className="page-title">
          {t("title")}: {s.club}
        </h1>
        <p className="text-sm opacity-90">
          {date(s.period.from)} – {date(s.period.to)}
        </p>
        <p className="mt-1 text-xs opacity-90">{t(`levelHelp.${s.level}`)}</p>
      </div>
      <PeriodForm period={period} />
      <nav className="flex flex-wrap gap-2 text-sm">
        {blocks.map(([part, title]) => (
          <a key={part} href={`#${part}`} className="rounded-full bg-slate-100 px-3 py-1 hover:bg-slate-200">
            {title}
          </a>
        ))}
      </nav>
      {s.averages_hidden && <p className="text-xs text-slate-500">{t("averagesHidden")}</p>}

      <Block part="members" title={t("members")} excel={excel("members")}>
        <Tiles
          items={[
            [t("players"), String(m.players), t("newN", { n: m.new })],
            [t("withLogin"), String(m.with_login), pct(pctOf(m.with_login, m.players))],
            [t("active"), String(m.active), pct(pctOf(m.active, m.players))],
            [t("leftHanded"), String(m.left_handed), m.no_birth_date ? t("noBirthDate", { n: m.no_birth_date }) : ""],
          ]}
        />
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Sub>{t("ages")}</Sub>
            <Bars rows={m.ages.map((a) => ({ label: a.group, value: a.count, max: maxAge }))} />
          </div>
          <div className="flex flex-col gap-2">
            <Sub>{t("rankingLetters")}</Sub>
            <Bars rows={m.rankings.map((a) => ({ label: <span className="font-mono">{a.letter}</span>, value: a.count, max: maxLetter }))} />
          </div>
        </div>
      </Block>

      <Block part="training" title={t("training")} excel={excel("training")}>
        <Tiles
          items={[
            [t("given"), String(tr.given), t("cancelledN", { n: tr.cancelled })],
            [t("attendance"), pct(tr.attendance), tr.me_attendance != null ? t("meAttendance", { pct: tr.me_attendance }) : ""],
            [t("groups"), String(tr.per_group.length)],
            [t("exercisesUsed"), String(tr.exercises.reduce((n, x) => n + x.used, 0))],
          ]}
        />
        {tr.per_month.length > 1 && (
          <>
            <Sub>{t("perMonth")}</Sub>
            <Bars rows={tr.per_month.map((x) => ({ label: format.dateTime(new Date(x.month), { month: "short", year: "2-digit" }), value: x.pct ?? 0, max: 100, right: pct(x.pct) }))} />
          </>
        )}
        {tr.per_group.length > 0 && (
          <>
            <Sub>{t("perGroup")}</Sub>
            <Bars rows={tr.per_group.map((x) => ({ label: x.name, value: x.pct ?? 0, max: 100, right: pct(x.pct) }))} />
          </>
        )}
        {tr.themes.length > 0 && (
          <>
            <Sub>{t("themes")}</Sub>
            <Bars rows={tr.themes.map((x) => ({ label: themeName(x), value: x.minutes, max: maxTheme, right: `${x.minutes}′` }))} />
          </>
        )}
        {tr.exercises.length > 0 && (
          <>
            <Sub>{t("exercises")}</Sub>
            <ol className="flex flex-col gap-1 text-sm">
              {tr.exercises.map((x) => (
                <li key={x.id} className="flex justify-between gap-2">
                  <Link href={`/exercises/${x.id}`} className="truncate hover:text-brand">
                    {x.number ? `${x.number}${x.variant ?? ""} · ` : ""}
                    {x.title}
                  </Link>
                  <span className="shrink-0 text-slate-500">
                    {t("usedN", { n: x.used })}
                    {x.avg != null ? ` · ${star(x.avg)}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {tr.players.length > 0 && (
          <>
            <Sub>{t("perPlayer")}</Sub>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1">{t("player")}</th>
                  <th className="py-1 text-right">{t("attendance")}</th>
                  <th className="py-1 text-right">★</th>
                </tr>
              </thead>
              <tbody>
                {tr.players.map((p) => (
                  <tr key={p.id} className={`border-t border-slate-100 ${p.me ? "bg-amber-50 font-semibold" : ""}`}>
                    <td className="py-1">
                      <Link href={`/players/${p.id}`} className="hover:text-brand">
                        {p.name}
                      </Link>
                      {p.me && me}
                    </td>
                    <td className="py-1 text-right">
                      {pct(p.pct)} <span className="text-xs text-slate-500">({p.total})</span>
                    </td>
                    <td className="py-1 text-right">{star(p.avg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Block>

      <Block part="interclub" title={t("interclub")} excel={excel("interclub")}>
        <Tiles
          items={[
            [t("games"), String(ic.games), tms("wonLost", { won: ic.won, lost: ic.games - ic.won })],
            [t("winPct"), pct(pctOf(ic.won, ic.games))],
            [tms("home"), pct(pctOf(ic.home?.won ?? 0, ic.home?.played ?? 0)), `${ic.home?.won ?? 0}/${ic.home?.played ?? 0}`],
            [tms("away"), pct(pctOf(ic.away?.won ?? 0, ic.away?.played ?? 0)), `${ic.away?.won ?? 0}/${ic.away?.played ?? 0}`],
          ]}
        />
        {ic.teams.length > 0 && (
          <>
            <Sub>{t("teams")}</Sub>
            <ul className="flex flex-col gap-1 text-sm">
              {ic.teams.map((x) => (
                <li key={x.team} className="flex justify-between gap-2">
                  <span>
                    <strong>{x.team}</strong> {x.division && <span className="text-slate-500">{x.division}</span>}
                  </span>
                  <span className="tabular-nums">{t("teamLine", { won: x.won, drawn: x.drawn, lost: x.lost })}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {ic.scores.length > 0 && (
          <>
            <Sub>{tms("scores")}</Sub>
            <Bars rows={ic.scores.map((x) => ({ label: <span className="font-mono font-semibold">{x.score}</span>, value: x.count, max: maxScore, tone: x.won ? "won" : "lost" }))} />
          </>
        )}
        {ic.per_ranking.length > 0 && (
          <>
            <Sub>{tms("perRanking")}</Sub>
            <Bars
              rows={ic.per_ranking.map((x) => ({
                label: <span className="font-mono">{rankingGroupLabel(x.ranking)}</span>,
                value: x.played,
                max: maxOpp,
                right: `${x.won}/${x.played} · ${pct(pctOf(x.won, x.played))}`,
              }))}
            />
          </>
        )}
        {ic.players.length > 0 && (
          <>
            <Sub>{s.level === "member" ? t("topTen") : t("perPlayer")}</Sub>
            <ol className="flex flex-col gap-1 text-sm">
              {ic.players.map((p, i) => (
                <li key={p.id} className={`grid grid-cols-[1.5rem_1fr_4rem_3rem] gap-2 ${p.me ? "rounded bg-amber-50 font-semibold" : ""}`}>
                  <span className="text-slate-500">{i + 1}.</span>
                  <span className="truncate">
                    {p.name} <span className="font-mono text-xs text-slate-500">{p.ranking}</span>
                    {p.me && me}
                  </span>
                  <span className="text-right tabular-nums">
                    {p.won}/{p.played}
                  </span>
                  <span className="text-right font-semibold tabular-nums">{pct(pctOf(p.won, p.played))}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Block>

      <Block part="tournaments" title={t("tournaments")} excel={excel("tournaments")}>
        <Tiles
          items={[
            [t("events"), String(to.events)],
            [t("participants"), String(to.participants)],
            [t("games"), String(to.games), tms("wonLost", { won: to.won, lost: to.games - to.won })],
            [t("winPct"), pct(pctOf(to.won, to.games))],
          ]}
        />
        {to.countries.length > 0 && (
          <p className="flex flex-wrap gap-2 text-sm">
            {to.countries.map((c) => (
              <span key={c.country} className="rounded-full bg-slate-100 px-2 py-0.5">
                {flag(c.country)} {countryName(c.country, locale)} · {c.events}
              </span>
            ))}
          </p>
        )}
        {to.placings.length > 0 && (
          <>
            <Sub>{t("placings")}</Sub>
            <ul className="flex flex-col gap-1 text-sm">
              {to.placings.map((x, i) => (
                <li key={i} className={`flex flex-wrap justify-between gap-2 ${x.me ? "rounded bg-amber-50 font-semibold" : ""}`}>
                  <span>
                    {x.player}
                    {x.me && me}: <strong>{x.result}</strong>
                  </span>
                  <Link href={`/matches/${x.event_id}`} className="text-slate-500 hover:text-brand">
                    {x.country ? `${flag(x.country)} ` : ""}
                    {x.event} · {date(x.date)}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Block>

      <Block part="rankings" title={t("rankings")} excel={excel("rankings")}>
        <Tiles
          items={[
            [t("season"), `${2000 + rk.season - 1}-${String(rk.season).padStart(2, "0")}`],
            [t("up"), `↑ ${rk.up}`],
            [t("down"), `↓ ${rk.down}`],
            [t("same"), `= ${rk.same}`],
          ]}
        />
        {rk.distribution.length > 0 && (
          <>
            <Sub>{t("distribution")}</Sub>
            <ul className="flex flex-col gap-1.5 text-sm">
              {rk.distribution.map((x) => (
                <li key={x.letter} className="grid grid-cols-[2rem_1fr_5rem] items-center gap-2">
                  <span className="font-mono font-semibold">{x.letter}</span>
                  <span className="flex flex-col gap-0.5">
                    <span className="h-2.5 rounded-full bg-brand" style={{ width: `${(100 * x.now) / maxDist}%` }} />
                    <span className="h-1.5 rounded-full bg-slate-300" style={{ width: `${(100 * x.before) / maxDist}%` }} />
                  </span>
                  <span className="text-right tabular-nums">
                    {x.now} <span className="text-xs text-slate-500">({x.before})</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">{t("distributionHelp")}</p>
          </>
        )}
        {rk.movers.length > 0 && (
          <>
            <Sub>{t("movers")}</Sub>
            <ul className="flex flex-col gap-1 text-sm">
              {rk.movers.map((x, i) => (
                <li key={i} className={`flex justify-between gap-2 ${x.me ? "rounded bg-amber-50 font-semibold" : ""}`}>
                  <span>
                    {x.name}
                    {x.me && me}
                  </span>
                  <span className={`font-mono ${x.steps > 0 ? "text-emerald-700" : "text-red-700"}`}>
                    {x.from} → {x.to} {x.steps > 0 ? "↑" : "↓"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Block>

      <Block part="development" title={t("development")} excel={excel("development")}>
        <Tiles
          items={[
            [t("technique"), star(dv.technique), dv.me_technique != null ? t("meTechnique", { avg: Number(dv.me_technique).toFixed(1) }) : ""],
            [t("goalsOpen"), String(dv.goals?.open ?? 0)],
            [t("goalsAchieved"), String(dv.goals?.achieved ?? 0)],
            [t("goalsDropped"), String(dv.goals?.dropped ?? 0)],
          ]}
        />
        {dv.aspects && Object.keys(dv.aspects).length > 0 && (
          <>
            <Sub>{t("aspects")}</Sub>
            <Bars rows={Object.entries(dv.aspects).map(([k, v]) => ({ label: tm(`aspect.${k}`), value: Number(v), max: 5, right: star(v) }))} />
          </>
        )}
        {dv.work_points.length > 0 && (
          <>
            <Sub>{t("workPoints")}</Sub>
            <Bars
              rows={dv.work_points.map((x) => ({
                label: tt(`stroke.${x.stroke}`),
                value: x.errors,
                max: Math.max(1, ...dv.work_points.map((y) => y.points)),
                right: t("errorsLine", { errors: x.errors, points: x.points }),
                tone: "lost",
              }))}
            />
          </>
        )}
      </Block>

      {s.trainers && (
        <Block part="trainers" title={t("trainers")} excel={excel("trainers")}>
          {s.trainers.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1">{t("trainer")}</th>
                  <th className="py-1 text-right">{t("given")}</th>
                  <th className="py-1 text-right">{t("rated")}</th>
                  <th className="py-1 text-right">{t("attendance")}</th>
                </tr>
              </thead>
              <tbody>
                {s.trainers.map((x) => (
                  <tr key={x.name} className="border-t border-slate-100">
                    <td className="py-1">{x.name}</td>
                    <td className="py-1 text-right">{x.given}</td>
                    <td className="py-1 text-right">{x.rated}</td>
                    <td className="py-1 text-right">{pct(x.attendance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-slate-600">{t("none")}</p>
          )}
        </Block>
      )}

      <Block part="live" title={t("live")} excel={excel("live")}>
        <Tiles
          items={[
            [t("liveGames"), String(s.live.games)],
            [t("followers"), String(s.live.followers)],
          ]}
        />
      </Block>
    </div>
  );
}
