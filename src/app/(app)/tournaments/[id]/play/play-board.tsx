"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import * as e from "@/lib/tournament/engine.ts";
import { flush, load, runOp, save, view, type Op, type Stored } from "@/lib/tournament/sync.ts";
import { WIDE } from "../../wide";
import { TournamentBracket } from "@/components/tournament-bracket";
import { useBracketLabels } from "@/components/use-bracket-labels";

type Tab = "playing" | "ready" | "done" | "groups" | "knockout";
const TABS: Tab[] = ["playing", "ready", "done", "groups", "knockout"];
const POLL_MS = 8000;

const newId = () => crypto.randomUUID();
const score = (m: e.MatchView) => (m.walkover === 1 ? null : m.sets.map(([a, b]) => `${a}-${b}`).join(" "));
const setsWon = (m: e.MatchView) => {
  const a = m.sets.filter(([x, y]) => x > y).length;
  return `${a}-${m.sets.length - a}`;
};

/**
 * The screen at the tournament desk: matches at a table, waiting, played, per group and the knockout.
 * Everything is done on the laptop first (also offline) and sent when there is a connection.
 */
export function PlayBoard({ url, anonKey, initial }: { url: string; anonKey: string; initial: e.State }) {
  const t = useTranslations("tournaments.play");
  const labels = useBracketLabels();
  const id = initial.tournament.id;
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const [stored, setStored] = useState<Stored>(() => ({ state: initial, queue: [], conflicts: [], errors: [], synced_at: Date.now() }));
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [tab, setTab] = useState<Tab>("playing");
  const [seriesFilter, setSeriesFilter] = useState("");
  const [query, setQuery] = useState("");
  const [entry, setEntry] = useState<e.MatchView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const storedRef = useRef(stored);
  const busy = useRef(false);
  const again = useRef(false);
  const syncRef = useRef<() => Promise<void>>(async () => {});

  // Keep what is on the laptop (a newer tournament or actions not sent yet) over what the page brought.
  useEffect(() => {
    const local = load(id);
    if (local && (local.queue.length || local.conflicts.length || local.state.tournament.revision >= initial.tournament.revision)) {
      const next = local.state.tournament.revision >= initial.tournament.revision ? local : { ...local, state: initial };
      storedRef.current = next;
      setStored(next); // eslint-disable-line react-hooks/set-state-in-effect -- read once from the laptop after the first render
    }
    setOnline(navigator.onLine);
  }, [id, initial]);

  const commit = useCallback((next: Stored) => {
    storedRef.current = next;
    save(id, next);
    setStored(next);
  }, [id]);

  const sync = useCallback(async () => {
    if (!navigator.onLine) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    setSyncing(true);
    try {
      const sent = storedRef.current.queue;
      const result = await flush(supabase, id, storedRef.current, "laptop");
      // Actions done while sending stay in the queue.
      const later = storedRef.current.queue.filter((op) => !sent.includes(op));
      commit({ ...result, queue: later });
      setOnline(true);
      if (later.length) again.current = true;
    } catch {
      setOnline(false);
    } finally {
      busy.current = false;
      setSyncing(false);
    }
    // Something was done while sending: send that too.
    if (again.current) {
      again.current = false;
      setTimeout(() => void syncRef.current(), 50);
    }
  }, [supabase, id, commit]);

  useEffect(() => {
    syncRef.current = sync;
  }, [sync]);

  useEffect(() => {
    const first = setTimeout(sync, 300);
    const timer = setInterval(sync, POLL_MS);
    const up = () => { setOnline(true); void sync(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, [sync]);

  // Keep the print page on this laptop too, so match sheets can be printed without internet.
  useEffect(() => {
    navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage({ type: "precache", paths: [`/tournaments/${id}/print`] })).catch(() => {});
  }, [id]);

  const state = useMemo(() => view(stored), [stored]);

  /** Do an action: check it on the laptop at once, show it, and send it. */
  const act = useCallback((op: Op) => {
    try {
      runOp(new e.Tx(view(storedRef.current)), op);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
      return false;
    }
    setNotice(null);
    commit({ ...storedRef.current, queue: [...storedRef.current.queue, op] });
    void sync();
    return true;
  }, [commit, sync]);

  // Tables filled automatically: also when nothing is done at the desk (the first matches of the day,
  // or a series whose start time has come). Every few seconds, only when it would call a match.
  useEffect(() => {
    const check = () => {
      if (busy.current || storedRef.current.queue.length) return;
      const tx = new e.Tx(view(storedRef.current));
      if (tx.s.tournament.auto_tables && e.fillTables(tx).length) act({ id: newId(), kind: "fill" });
    };
    const first = setTimeout(check, 1500);
    const timer = setInterval(check, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [act]);

  const tv = e.tournamentView(state);
  const series = tv.series.filter((s) => s.stage !== "registration");
  const inFilter = (m: { series_id: string }) => !seriesFilter || m.series_id === seriesFilter;
  const hall = e.hallView(state);
  const playing = hall.playing.filter(inFilter);
  const ready = hall.ready.filter(inFilter);
  const done = state.matches.filter((m) => m.status === "done" && m.walkover !== 2 && inFilter(m))
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? "")).map((m) => e.matchView(state, m.id));
  const found = query.trim() ? e.search(state, query) : null;
  const conflicts = stored.conflicts;

  const resolve = (index: number, keepMine: boolean) => {
    const c = conflicts[index];
    const rest = conflicts.filter((_, i) => i !== index);
    const next = { ...storedRef.current, conflicts: rest };
    if (keepMine) next.queue = [...next.queue, { ...c.op, id: newId(), version: c.saved.version, overwrite: true }];
    commit(next);
    void sync();
  };

  return (
    <div className={`${WIDE} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="flex gap-3 text-sm">
            <Link href={`/tournaments/${id}`} className="text-slate-500 hover:text-brand">← {t("beheer")}</Link>
            <a href={`/t/${tv.public_token}`} target="_blank" rel="noreferrer" className="text-slate-500 hover:text-brand">{t("livePage")} ↗</a>
            <Link href={`/tournaments/${id}/print?what=slips${seriesFilter ? `&s=${seriesFilter}` : ""}`} className="text-slate-500 hover:text-brand">{t("printSlips")}</Link>
            <Link href={`/tournaments/${id}/print?what=playing`} className="text-slate-500 hover:text-brand">{t("printPlaying")}</Link>
          </span>
          <h1 className="page-title">{tv.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span role="status" className={`rounded-full px-3 py-1 font-semibold ${online ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
            {online ? (syncing ? t("syncing") : t("online")) : t("offline")}
          </span>
          {stored.queue.length > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-800">{t("waiting", { count: stored.queue.length })}</span>}
          <select value={seriesFilter} onChange={(ev) => setSeriesFilter(ev.target.value)} aria-label={t("filter")} className="input py-1 text-sm">
            <option value="">{t("allSeries")}</option>
            {series.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("search")} aria-label={t("search")} className="input w-56 py-1 text-sm" />
        </div>
      </div>

      {notice && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{notice}</p>}
      {stored.errors.length > 0 && (
        <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {t("notSaved")} {stored.errors.join(" · ")}
          <button className="ml-2 underline" onClick={() => commit({ ...storedRef.current, errors: [] })}>{t("ok")}</button>
        </div>
      )}

      {conflicts.map((c, i) => {
        const saved = c.saved;
        const mine = c.op.walkover ? t("walkoverWins", { name: (c.op.walkover === 1 ? saved.player1 : saved.player2)?.name ?? "" }) : (c.op.sets ?? []).map(([a, b]) => `${a}-${b}`).join(" ");
        const theirs = saved.walkover === 1 ? t("walkoverWins", { name: (saved.winner_id === saved.player1_id ? saved.player1 : saved.player2)?.name ?? "" }) : score(saved);
        return (
          <section key={c.op.id} className="card flex flex-col gap-2 ring-2 ring-amber-400">
            <h2>{t("conflictTitle", { number: saved.number, series: saved.series })}</h2>
            <p className="text-sm">{saved.player1?.name} – {saved.player2?.name}</p>
            <p className="text-sm text-slate-600">{t("conflictText")}</p>
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => resolve(i, false)}>{t("keepSaved", { score: theirs ?? "" })}</button>
              <button className="btn-primary" onClick={() => resolve(i, true)}>{t("keepMine", { score: mine })}</button>
            </div>
          </section>
        );
      })}

      {found && (
        <section className="card flex flex-col gap-2">
          <h2>{t("searchResults")}</h2>
          {found.matches.map((m) => (
            <MatchRow key={m.id} m={m} t={t} onEnter={() => setEntry(m)} />
          ))}
          {found.players.map((p) => (
            <div key={p.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
              <span><b>{p.name}</b> · {p.series}{p.group && ` · ${t("group", { n: p.group.number })}`}{p.group?.table_no ? ` · ${t("table", { n: p.group.table_no })}` : ""}</span>
              <span className="text-slate-600">
                {p.playing ? t("nowAtTable", { n: p.playing.table_no ?? 0 }) : p.next.length ? t("nextMatch", { number: p.next[0].number }) : ""}
                {p.umpire[0] && <span className="block text-xs">{umpireDuty(p.umpire[0], t)}</span>}
              </span>
            </div>
          ))}
          {found.umpires.map((u) => (
            <div key={u.name} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
              <span><b>{u.name}</b> · {t("official")}</span>
              <span className="text-slate-600">{u.umpire.slice(0, 3).map((m) => <span key={m.id} className="block text-xs">{umpireDuty(m, t)} · {m.series}</span>)}</span>
            </div>
          ))}
          {!found.matches.length && !found.players.length && !found.umpires.length && <p className="text-sm text-slate-600">{t("nothingFound")}</p>}
        </section>
      )}

      <nav className="flex flex-wrap gap-1" aria-label={t("tabs")}>
        {TABS.map((k) => {
          const n = k === "playing" ? playing.length : k === "ready" ? ready.length : k === "done" ? done.length : null;
          return (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={`rounded-xl px-4 py-2 text-sm font-semibold ${tab === k ? "bg-brand text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>
              {t(`tab.${k}`)}{n !== null && ` (${n})`}
            </button>
          );
        })}
      </nav>

      {tab === "playing" && (
        <section className="flex flex-col gap-3">
          <p className="text-sm text-slate-600">{t("freeTables", { tables: hall.free.join(", ") || "–" })}</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {playing.map((m) => (
              <div key={m.id} className="card flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="rounded-lg bg-ink px-2 py-0.5 text-lg font-black text-white">{t("table", { n: m.table_no ?? 0 })}</span>
                  <span className="text-xs text-slate-500">{m.series} · {m.stage} · {t("matchNo", { number: m.number })}</span>
                </div>
                <div className="font-semibold">{m.player1?.name} – {m.player2?.name}</div>
                {m.umpire && <div className="text-xs text-slate-500">{t("umpire", { name: m.umpire.name })}</div>}
                <div className="flex gap-2">
                  <button className="btn-primary px-3 py-1" onClick={() => setEntry(m)}>{t("enter")}</button>
                  <button className="btn-secondary px-3 py-1" onClick={() => act({ id: newId(), kind: "uncall", match_id: m.id })}>{t("uncall")}</button>
                  <Link href={`/tournaments/${id}/print?what=match&m=${m.id}`} className="btn-secondary px-3 py-1">{t("slip")}</Link>
                </div>
              </div>
            ))}
            {!playing.length && <p className="text-sm text-slate-600">{t("nonePlaying")}</p>}
          </div>
        </section>
      )}

      {tab === "ready" && (
        <section className="card flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">{t("freeTables", { tables: hall.free.join(", ") || "–" })}</p>
            <button className="btn-secondary px-3 py-1" onClick={() => act({ id: newId(), kind: "fill" })}>{t("fill")}</button>
          </div>
          <ul className="flex flex-col divide-y divide-slate-100">
            {ready.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="text-slate-500">{m.series} · {m.stage} · {t("matchNo", { number: m.number })}</span>{" "}
                  <b>{m.player1?.name} – {m.player2?.name}</b>
                  {(m.blocked.length > 0 || m.wait) && (
                    <span className="ml-2 text-xs text-amber-700">{m.blocked.length ? t("stillPlaying", { names: m.blocked.join(", ") }) : m.wait}</span>
                  )}
                </span>
                <span className="flex items-center gap-1">
                  <CallForm free={hall.free} preferred={m.group_table} t={t} onCall={(table) => act({ id: newId(), kind: "call", match_id: m.id, table })} />
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setEntry(m)}>{t("enter")}</button>
                </span>
              </li>
            ))}
            {!ready.length && <li className="py-2 text-sm text-slate-600">{t("noneReady")}</li>}
          </ul>
        </section>
      )}

      {tab === "done" && (
        <section className="card flex flex-col divide-y divide-slate-100">
          {done.map((m) => <MatchRow key={m.id} m={m} t={t} onEnter={() => setEntry(m)} />)}
          {!done.length && <p className="text-sm text-slate-600">{t("noneDone")}</p>}
        </section>
      )}

      {tab === "groups" && state.groups.length > 0 && (
        <div className="flex justify-end">
          <Link href={`/tournaments/${id}/print?what=slips&part=groups${seriesFilter ? `&s=${seriesFilter}` : ""}`} className="btn-secondary px-3 py-1 text-sm">{t("slipsAllGroups")}</Link>
        </div>
      )}
      {tab === "groups" && (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {!state.groups.length && <p className="text-sm text-slate-600">{t("noGroups")}</p>}
          {series.filter((s) => !seriesFilter || s.id === seriesFilter).flatMap((s) => e.seriesView(state, s.id).groups.map((g) => (
            <div key={g.id} className="card flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <h2>{s.name} · {t("group", { n: g.number })}{g.table_no ? ` · ${t("table", { n: g.table_no })}` : ""}</h2>
                <Link href={`/tournaments/${id}/print?what=slips&g=${g.id}`} className="btn-secondary shrink-0 px-2 py-0.5 text-xs">{t("slipsGroup")}</Link>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {g.standings.map((r) => (
                    <tr key={r.player_id} className="border-t border-slate-100">
                      <td className="w-6">{r.rank}</td>
                      <td>{r.player.name}</td>
                      <td className="text-right">{r.won}</td>
                      <td className="text-right text-slate-500">{r.gamesWon}-{r.gamesLost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="flex flex-col divide-y divide-slate-100">
                {g.matches.map((m) => <MatchRow key={m.id} m={m} t={t} onEnter={() => setEntry(m)} small />)}
              </ul>
            </div>
          )))}
        </div>
      )}

      {tab === "knockout" && (
        <div className="flex flex-col gap-3">
          {series.filter((s) => !seriesFilter || s.id === seriesFilter).map((s) => {
            const v = e.seriesView(state, s.id);
            if (!v.knockout.length) return null;
            return (
              <section key={s.id} className="card flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2>{s.name}</h2>
                  <Link href={`/tournaments/${id}/print?what=slips&part=knockout&s=${s.id}`} className="btn-secondary px-3 py-1 text-sm">{t("slipsKnockout")}</Link>
                </div>
                <TournamentBracket matches={v.knockout} labels={labels} onOpen={(m) => setEntry(m)} />
                {v.podium.length > 0 && <p className="text-sm">{v.podium.map((p) => `${p.place}. ${p.player?.name}`).join(" · ")}</p>}
              </section>
            );
          })}
        </div>
      )}

      {/* The match can be gone after sending (the draw was undone on another laptop): then close. */}
      {entry && state.matches.some((x) => x.id === entry.id) && (
        <EntryDialog
          m={e.matchView(state, entry.id)}
          umpires={e.umpireOptions(state, entry.id)}
          onUmpire={(u) => act({ id: newId(), kind: "umpire", match_id: entry.id, ...u })}
          t={t}
          onClose={() => setEntry(null)}
          onSave={(input) => {
            const m = e.matchView(state, entry.id);
            if (act({ id: newId(), kind: "result", match_id: m.id, version: m.version, ...input })) setEntry(null);
          }}
        />
      )}
    </div>
  );
}

type T = ReturnType<typeof useTranslations<"tournaments.play">>;

/** What an umpire does for a match: umpiring now at a table, or next. */
function umpireDuty(m: e.MatchView, t: T) {
  return m.status === "playing" ? t("umpireAtTable", { n: m.table_no ?? 0, number: m.number }) : t("umpireOf", { number: m.number });
}

function MatchRow({ m, t, onEnter, small }: { m: e.MatchView; t: T; onEnter: () => void; small?: boolean }) {
  const can = !!m.player1 && !!m.player2;
  return (
    <li className={`flex flex-wrap items-center justify-between gap-2 ${small ? "py-1 text-xs" : "py-2 text-sm"}`}>
      <span>
        <span className="text-slate-500">{m.group_match_no ?? m.number}.</span>{" "}
        <span className={m.winner_id === m.player1_id ? "font-bold" : ""}>{m.player1?.name ?? "…"}</span> –{" "}
        <span className={m.winner_id === m.player2_id && m.winner_id ? "font-bold" : ""}>{m.player2?.name ?? "…"}</span>
        {!small && <span className="text-slate-500"> · {m.series} · {m.stage} · {t("matchNo", { number: m.number })}</span>}
        {!small && m.umpire && <span className="text-slate-500"> · {t("umpire", { name: m.umpire.name })}</span>}
      </span>
      <span className="flex items-center gap-2">
        {m.status === "done" && <span className="font-semibold">{m.walkover === 1 ? t("walkover") : `${setsWon(m)} (${score(m)})`}</span>}
        {m.status === "playing" && <span className="text-emerald-700">{t("table", { n: m.table_no ?? 0 })}</span>}
        {can && <button className="btn-secondary px-2 py-0.5 text-xs" onClick={onEnter}>{m.status === "done" ? t("change") : t("enter")}</button>}
      </span>
    </li>
  );
}

function CallForm({ free, preferred, t, onCall }: { free: number[]; preferred: number | null; t: T; onCall: (table: number) => void }) {
  const [table, setTable] = useState<string>(preferred && free.includes(preferred) ? String(preferred) : String(free[0] ?? ""));
  if (!free.length) return null;
  const value = free.includes(Number(table)) ? table : String(free[0]);
  return (
    <>
      <select value={value} onChange={(ev) => setTable(ev.target.value)} aria-label={t("chooseTable")} className="input py-0.5 text-xs">
        {free.map((n) => <option key={n} value={n}>{t("table", { n })}</option>)}
      </select>
      <button className="btn-primary px-2 py-1 text-xs" onClick={() => onCall(Number(value))}>{t("call")}</button>
    </>
  );
}

function EntryDialog({ m, umpires, onUmpire, t, onClose, onSave }: {
  m: e.MatchView; umpires: ReturnType<typeof e.umpireOptions>; onUmpire: (u: { entry_id?: string; name?: string; auto?: boolean }) => void;
  t: T; onClose: () => void;
  onSave: (input: { sets?: [number, number][]; walkover?: 1 | 2; wo_reason?: string | null }) => void;
}) {
  const [sets, setSets] = useState<[string, string][]>(() => {
    const filled: [string, string][] = m.walkover ? [] : m.sets.map(([a, b]) => [String(a), String(b)]);
    while (filled.length < m.best_of) filled.push(["", ""]);
    return filled;
  });
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState(m.wo_reason ?? "");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const submit = () => {
    const list = sets.filter(([a, b]) => a !== "" || b !== "").map(([a, b]) => [Number(a), Number(b)] as [number, number]);
    try {
      e.validateSets(list, m.best_of);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    onSave({ sets: list });
  };
  const quick = (i: number, side: 0 | 1, v: string) => {
    const next = sets.map((x) => [...x] as [string, string]);
    next[i][side] = v;
    setSets(next);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t("enterTitle")} className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onKeyDown={(ev) => ev.key === "Escape" && onClose()}>
      <form className="card flex w-full max-w-md flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        <div className="text-xs text-slate-500">{m.series} · {m.stage} · {t("matchNo", { number: m.number })}{m.table_no ? ` · ${t("table", { n: m.table_no })}` : ""}</div>
        <h2 className="text-lg">{t("enterTitle")}</h2>
        <table className="text-sm">
          <thead>
            <tr><th></th><th className="w-20 text-left font-semibold">{m.player1?.name}</th><th className="w-20 text-left font-semibold">{m.player2?.name}</th></tr>
          </thead>
          <tbody>
            {sets.map(([a, b], i) => (
              <tr key={i}>
                <td className="pr-2 text-slate-500">{t("set", { n: i + 1 })}</td>
                <td><input ref={i === 0 ? first : undefined} inputMode="numeric" value={a} onChange={(ev) => quick(i, 0, ev.target.value.replace(/\D/g, ""))} aria-label={`${t("set", { n: i + 1 })} ${m.player1?.name}`} className="input w-20 py-1" /></td>
                <td><input inputMode="numeric" value={b} onChange={(ev) => quick(i, 1, ev.target.value.replace(/\D/g, ""))} aria-label={`${t("set", { n: i + 1 })} ${m.player2?.name}`} className="input w-20 py-1" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary">{t("save")}</button>
          <button type="button" className="btn-secondary" onClick={onClose}>{t("cancel")}</button>
        </div>
        {m.status !== "done" && (
          <label className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-sm">
            {t("umpireLabel")}
            <select
              value={m.umpire ? (m.umpire.entry_id ? `p:${m.umpire.entry_id}` : `o:${m.umpire.name}`) : ""}
              onChange={(ev) => {
                const v = ev.target.value;
                onUmpire(v === "auto" ? { auto: true } : v.startsWith("p:") ? { entry_id: v.slice(2) } : { name: v.slice(2) });
              }}
              className="input flex-1 py-1"
            >
              {!m.umpire && <option value="">{t("noUmpire")}</option>}
              {m.umpire && !m.umpire.entry_id && !umpires.officials.includes(m.umpire.name) && <option value={`o:${m.umpire.name}`}>{m.umpire.name}</option>}
              <option value="auto">{t("umpireAuto")}</option>
              {umpires.officials.length > 0 && (
                <optgroup label={t("officials")}>
                  {umpires.officials.map((o) => <option key={o} value={`o:${o}`}>{o}</option>)}
                </optgroup>
              )}
              <optgroup label={t("players")}>
                {umpires.players.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}{p.group ? ` (${t("group", { n: p.group })})` : ""}</option>)}
              </optgroup>
            </select>
          </label>
        )}
        <details className="border-t border-slate-100 pt-2 text-sm">
          <summary className="cursor-pointer font-semibold">{t("walkover")}</summary>
          <div className="mt-2 flex flex-col gap-2">
            <input list="wo-reasons" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder={t("reason")} aria-label={t("reason")} className="input py-1" />
            <datalist id="wo-reasons">{e.FORFEIT_REASONS.map((r) => <option key={r} value={r} />)}</datalist>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => onSave({ walkover: 1, wo_reason: reason || null })}>{t("walkoverWins", { name: m.player1?.name ?? "" })}</button>
              <button type="button" className="btn-secondary" onClick={() => onSave({ walkover: 2, wo_reason: reason || null })}>{t("walkoverWins", { name: m.player2?.name ?? "" })}</button>
            </div>
          </div>
        </details>
      </form>
    </div>
  );
}
