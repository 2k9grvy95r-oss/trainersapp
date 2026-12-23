"use client";

import { useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import * as e from "@/lib/tournament/engine.ts";
import { photoUrl } from "@/lib/tournament/photo.ts";
import { TournamentBracket } from "@/components/tournament-bracket";
import { useBracketLabels } from "@/components/use-bracket-labels";
import { TournamentSearchResults, type SearchT } from "@/components/tournament-search-results";
import { useFavorites } from "./favorites";
import { GroupCard, HallPlan, MatchCard, type CardsT } from "@/components/tournament-cards";

export type PublicData = Parameters<typeof e.publicState>[0];

const POLL_MS = 15000;

/** Live page for players and spectators: tables, results, groups and the knockout, refreshed every 15 seconds. */
export function LiveTournament({ url, anonKey, token, initial }: { url: string; anonKey: string; token: string; initial: PublicData }) {
  const t = useTranslations("tournaments.live");
  const st = useTranslations("tournaments.search") as unknown as SearchT;
  const ct = useTranslations("tournaments.cards") as unknown as CardsT;
  const [table, setTable] = useState<number | null>(null);
  const [now, setNow] = useState(() => new Date());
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
        setNow(new Date());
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
  const favs = useFavorites(token, state, supabase);
  const current = series.find((s) => s.id === view);
  const tdate = data.tournament.date_from ? format.dateTime(new Date(`${data.tournament.date_from}T12:00:00Z`), { dateStyle: "long" }) : null;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-3 p-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
        <p className="page-sub">{t("title")}</p>
        <h1 className="page-title">{data.tournament.name}</h1>
        <p className="text-sm text-slate-600">{[tdate, data.tournament.venue].filter(Boolean).join(" · ")}</p>
        <p className="text-xs text-slate-500">{t("updated", { time: format.dateTime(updated, { timeStyle: "short" }) })}</p>
        </div>
        <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("search")} aria-label={t("search")} className="input w-full sm:w-72" />
      </header>
      {found && (
        <TournamentSearchResults people={found.people} matches={found.matches} t={st} fav={favs.fav}
          onSeries={(id) => { setView(id); setQuery(""); }} onClose={() => setQuery("")} />
      )}

      <nav className="flex gap-1 overflow-x-auto pb-1" aria-label={t("nav")}>
        {[{ id: "now", name: t("now") }, { id: "fav", name: `★ ${favs.title}${favs.keys.length ? ` (${favs.keys.length})` : ""}` }, { id: "results", name: t("results") }, ...series.map((s) => ({ id: s.id, name: s.name }))].map((x) => (
          <button key={x.id} onClick={() => setView(x.id)} aria-pressed={view === x.id}
            className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold ${view === x.id ? "bg-brand text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>
            {x.name}
          </button>
        ))}
      </nav>

      {!series.length && <p className="card text-sm text-slate-600">{t("nothingPublished")}</p>}

      {view === "now" && series.length > 0 && (
        <section className="flex flex-col gap-3">
          <HallPlan tables={state.tournament.tables} playing={hall.playing} now={now} t={ct} selected={table}
            onSelect={(n) => setTable(table === n ? null : n)} />
          {table && hall.playing.find((m) => m.table_no === table) && (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <MatchCard m={hall.playing.find((m) => m.table_no === table)!} t={ct} now={now} />
            </div>
          )}
          {!hall.playing.length && <p className="text-sm text-slate-600">{t("nonePlaying")}</p>}
        </section>
      )}

      {view === "fav" && (
        <>
          <TournamentSearchResults people={e.peopleCards(state, favs.keys)} matches={[]} t={st} fav={favs.fav}
            title={favs.title} empty={favs.empty} onSeries={(id) => setView(id)} />
          {favs.panel}
        </>
      )}

      {view === "results" && (
        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {hall.recent.map((m) => <MatchCard key={m.id} m={m} t={ct} />)}
          {!hall.recent.length && <p className="text-sm text-slate-600">{t("noResults")}</p>}
        </section>
      )}

      {current && <SeriesLive state={state} seriesId={current.id} url={url} t={t} ct={ct} />}
    </main>
  );
}

type T = ReturnType<typeof useTranslations<"tournaments.live">>;

function SeriesLive({ state, seriesId, url, t, ct }: { state: e.State; seriesId: string; url: string; t: T; ct: CardsT }) {
  const s = e.seriesView(state, seriesId);
  const photo = photoUrl(url, s.photo_path);
  const labels = useBracketLabels();
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-3">
      {s.start_time && <p className="text-sm text-slate-600">{t("starts", { at: format.dateTime(new Date(s.start_time), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) })}</p>}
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
          {s.groups.map((g) => <GroupCard key={g.id} g={g} t={ct} qualifiers={s.format === "groups" ? s.qualifiers : undefined} />)}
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
