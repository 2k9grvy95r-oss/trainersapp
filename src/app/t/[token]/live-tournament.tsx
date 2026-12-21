"use client";

import { useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import * as e from "@/lib/tournament/engine.ts";
import { photoUrl } from "@/lib/tournament/photo.ts";
import { TournamentBracket } from "@/components/tournament-bracket";
import { useBracketLabels } from "@/components/use-bracket-labels";

export type PublicData = Parameters<typeof e.publicState>[0];

const POLL_MS = 15000;
const score = (m: e.MatchView) => {
  if (m.walkover === 1) return null;
  const a = m.sets.filter(([x, y]) => x > y).length;
  return `${a}-${m.sets.length - a}`;
};
const detail = (m: e.MatchView) => m.sets.map(([a, b]) => `${a}-${b}`).join(", ");

/** Live page for players and spectators: tables, results, groups and the knockout, refreshed every 15 seconds. */
export function LiveTournament({ url, anonKey, token, initial }: { url: string; anonKey: string; token: string; initial: PublicData }) {
  const t = useTranslations("tournaments.live");
  const format = useFormatter();
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const [data, setData] = useState(initial);
  const [updated, setUpdated] = useState(() => new Date());
  const [view, setView] = useState<string>("now");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const load = async () => {
      if (document.hidden) return;
      const { data: fresh } = await supabase.rpc("tournament_public", { p_token: token });
      if (fresh) {
        setData(fresh as PublicData);
        setUpdated(new Date());
      }
    };
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [supabase, token]);

  const state = useMemo(() => e.publicState(data), [data]);
  const hall = e.hallView(state);
  const series = state.series.filter((s) => s.stage !== "registration" || state.entries.some((x) => x.series_id === s.id));
  const found = query.trim().length >= 2 ? e.search(state, query) : null;
  const current = series.find((s) => s.id === view);
  const tdate = data.tournament.date_from ? format.dateTime(new Date(`${data.tournament.date_from}T12:00:00Z`), { dateStyle: "long" }) : null;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-3 p-4">
      <header>
        <p className="page-sub">{t("title")}</p>
        <h1 className="page-title">{data.tournament.name}</h1>
        <p className="text-sm text-slate-600">{[tdate, data.tournament.venue].filter(Boolean).join(" · ")}</p>
        <p className="text-xs text-slate-500">{t("updated", { time: format.dateTime(updated, { timeStyle: "short" }) })}</p>
      </header>

      <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("search")} aria-label={t("search")} className="input" />
      {found && (
        <section className="card flex flex-col gap-2">
          {found.players.map((p) => (
            <div key={p.id} className="flex flex-col border-b border-slate-100 pb-2 text-sm last:border-0">
              <b>{p.name} <span className="font-normal text-slate-500">· {p.series}</span></b>
              <span>
                {p.group ? t("inGroup", { n: p.group.number }) : ""}
                {p.group?.table_no ? ` · ${t("table", { n: p.group.table_no })}` : ""}
                {p.group?.rank ? ` · ${t("rank", { n: p.group.rank })}` : ""}
              </span>
              {p.playing && <span className="font-semibold text-emerald-700">{t("playingNow", { n: p.playing.table_no ?? 0, opponent: (p.playing.player1?.id === p.id ? p.playing.player2 : p.playing.player1)?.name ?? "" })}</span>}
              {!p.playing && p.next[0] && <span>{t("next", { opponent: (p.next[0].player1?.id === p.id ? p.next[0].player2 : p.next[0].player1)?.name ?? "" })}</span>}
              {p.umpire[0] && <span className="text-slate-600">{umpireDuty(p.umpire[0], t)}</span>}
            </div>
          ))}
          {found.umpires.map((u) => (
            <div key={u.name} className="flex flex-col border-b border-slate-100 pb-2 text-sm last:border-0">
              <b>{u.name} <span className="font-normal text-slate-500">· {t("official")}</span></b>
              {u.umpire.slice(0, 3).map((m) => <span key={m.id} className={m.status === "playing" ? "font-semibold text-emerald-700" : "text-slate-600"}>{umpireDuty(m, t)} · {m.series}</span>)}
              {!u.umpire.length && <span className="text-slate-600">{t("noUmpireDuty")}</span>}
            </div>
          ))}
          {found.matches.map((m) => <MatchLine key={m.id} m={m} t={t} />)}
          {!found.players.length && !found.matches.length && !found.umpires.length && <p className="text-sm text-slate-600">{t("nothingFound")}</p>}
        </section>
      )}

      <nav className="flex gap-1 overflow-x-auto pb-1" aria-label={t("nav")}>
        {[{ id: "now", name: t("now") }, { id: "results", name: t("results") }, ...series.map((s) => ({ id: s.id, name: s.name }))].map((x) => (
          <button key={x.id} onClick={() => setView(x.id)} aria-pressed={view === x.id}
            className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold ${view === x.id ? "bg-brand text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>
            {x.name}
          </button>
        ))}
      </nav>

      {!series.length && <p className="card text-sm text-slate-600">{t("nothingPublished")}</p>}

      {view === "now" && series.length > 0 && (
        <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {hall.playing.map((m) => (
            <div key={m.id} className="card flex items-center gap-3 p-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-ink text-xl font-black text-white">{m.table_no}</span>
              <div className="min-w-0 text-sm">
                <div className="truncate font-semibold">{m.player1?.name}</div>
                <div className="truncate font-semibold">{m.player2?.name}</div>
                <div className="text-xs text-slate-500">{m.series} · {m.stage}</div>
                {m.umpire && <div className="text-xs text-slate-500">{t("umpireName", { name: m.umpire.name })}</div>}
              </div>
            </div>
          ))}
          {!hall.playing.length && <p className="text-sm text-slate-600">{t("nonePlaying")}</p>}
        </section>
      )}

      {view === "results" && (
        <section className="card flex flex-col divide-y divide-slate-100">
          {hall.recent.map((m) => <MatchLine key={m.id} m={m} t={t} withSeries />)}
          {!hall.recent.length && <p className="text-sm text-slate-600">{t("noResults")}</p>}
        </section>
      )}

      {current && <SeriesLive state={state} seriesId={current.id} url={url} t={t} />}
    </main>
  );
}

type T = ReturnType<typeof useTranslations<"tournaments.live">>;

/** What an umpire does for a match: umpiring now at a table, or next. */
function umpireDuty(m: e.MatchView, t: T) {
  return m.status === "playing" ? t("umpireAtTable", { n: m.table_no ?? 0, number: m.number }) : t("umpire", { number: m.number });
}

function MatchLine({ m, t, withSeries }: { m: e.MatchView; t: T; withSeries?: boolean }) {
  const w1 = m.status === "done" && m.winner_id === m.player1_id;
  const w2 = m.status === "done" && m.winner_id === m.player2_id;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5 text-sm">
      <span className="min-w-0">
        <span className={w1 ? "font-bold" : ""}>{m.player1?.name ?? "…"}</span> – <span className={w2 ? "font-bold" : ""}>{m.player2?.name ?? "…"}</span>
        {withSeries && <span className="block text-xs text-slate-500">{m.series} · {m.stage}</span>}
        {m.status !== "done" && m.umpire && <span className="block text-xs text-slate-500">{t("umpireName", { name: m.umpire.name })}</span>}
      </span>
      <span className="text-right">
        {m.status === "done" ? (
          m.walkover === 1 ? <span className="text-slate-600">{t("walkover")}</span> : <><b>{score(m)}</b> <span className="text-xs text-slate-500">({detail(m)})</span></>
        ) : m.status === "playing" ? (
          <span className="font-semibold text-emerald-700">{t("table", { n: m.table_no ?? 0 })}</span>
        ) : null}
      </span>
    </div>
  );
}

function SeriesLive({ state, seriesId, url, t }: { state: e.State; seriesId: string; url: string; t: T }) {
  const s = e.seriesView(state, seriesId);
  const photo = photoUrl(url, s.photo_path);
  const labels = useBracketLabels();
  return (
    <div className="flex flex-col gap-3">
      {s.podium.length > 0 && (
        <section className="card flex flex-col gap-1">
          <h2>{t("podium")}</h2>
          {s.podium.map((p, i) => <div key={i} className="text-sm"><b>{p.place}.</b> {p.player?.name} <span className="text-slate-500">{p.player?.club}</span></div>)}
          {/* eslint-disable-next-line @next/next/no-img-element -- photo from the public bucket */}
          {photo && <img src={photo} alt={t("podium")} className="mt-2 max-h-80 w-full rounded-lg object-contain" />}
        </section>
      )}
      {s.groups.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {s.groups.map((g) => (
            <section key={g.id} className="card flex flex-col gap-2">
              <h2>{t("inGroup", { n: g.number })}{g.table_no ? ` · ${t("table", { n: g.table_no })}` : ""}</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr><th className="w-6">#</th><th>{t("player")}</th><th className="text-right">{t("won")}</th><th className="text-right">{t("sets")}</th></tr>
                </thead>
                <tbody>
                  {g.standings.map((r) => (
                    <tr key={r.player_id} className={`border-t border-slate-100 ${r.rank <= s.qualifiers && s.format === "groups" ? "font-semibold" : ""}`}>
                      <td>{r.rank}</td>
                      <td>{r.player.name}<div className="text-xs font-normal text-slate-500">{[r.player.ranking, r.player.club].filter(Boolean).join(" · ")}</div></td>
                      <td className="text-right">{r.won}</td>
                      <td className="text-right">{r.gamesWon}-{r.gamesLost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="divide-y divide-slate-100">{g.matches.map((m) => <MatchLine key={m.id} m={m} t={t} />)}</div>
            </section>
          ))}
        </div>
      )}
      {s.knockout.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2>{t("knockout")}</h2>
          <TournamentBracket matches={s.knockout} labels={labels} />
        </section>
      )}
      {!s.groups.length && !s.knockout.length && <p className="card text-sm text-slate-600">{t("notDrawn")}</p>}
    </div>
  );
}
