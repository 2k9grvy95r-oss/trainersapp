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
import { TournamentSearchResults, type SearchT } from "@/components/tournament-search-results";
import { GroupCard, HallPlan, MatchCard, type CardsT } from "@/components/tournament-cards";

type Tab = "playing" | "ready" | "done" | "groups" | "knockout";
const TABS: Tab[] = ["playing", "ready", "done", "groups", "knockout"];
const POLL_MS = 8000;

const newId = () => crypto.randomUUID();
const score = (m: e.MatchView) => (m.walkover === 1 ? null : m.sets.map(([a, b]) => `${a}-${b}`).join(" "));

/**
 * The screen at the tournament desk: matches at a table, waiting, played, per group and the knockout.
 * Everything is done on the laptop first (also offline) and sent when there is a connection.
 * A helper (link without account) gets the same screen, but only enters results.
 */
export function PlayBoard({ url, anonKey, initial, helper }: { url: string; anonKey: string; initial: e.State; helper?: { token: string; name: string } }) {
  const t = useTranslations("tournaments.play");
  const st = useTranslations("tournaments.search") as unknown as SearchT;
  const ct = useTranslations("tournaments.cards") as unknown as CardsT;
  const [table, setTable] = useState<number | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const labels = useBracketLabels();
  const id = initial.tournament.id;
  const token = helper?.token;
  const store = token ? `${id}:helper` : id; // what a helper keeps has no member numbers: never mix the two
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
    const local = load(store);
    if (local && (local.queue.length || local.conflicts.length || local.state.tournament.revision >= initial.tournament.revision)) {
      const next = local.state.tournament.revision >= initial.tournament.revision ? local : { ...local, state: initial };
      storedRef.current = next;
      setStored(next); // eslint-disable-line react-hooks/set-state-in-effect -- read once from the laptop after the first render
    }
    setOnline(navigator.onLine);
  }, [store, initial]);

  const commit = useCallback((next: Stored) => {
    storedRef.current = next;
    save(store, next);
    setStored(next);
  }, [store]);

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
      const result = await flush(supabase, { id, helper: token }, storedRef.current, "laptop");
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
  }, [supabase, id, token, commit]);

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
    if (token) return;
    navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage({ type: "precache", paths: [`/tournaments/${id}/print`] })).catch(() => {});
  }, [id, token]);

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
    if (token) return;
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
  }, [act, token]);

  const tv = e.tournamentView(state);
  const series = tv.series.filter((s) => s.stage !== "registration");
  const inFilter = (m: { series_id: string }) => !seriesFilter || m.series_id === seriesFilter;
  const hall = e.hallView(state);
  const playing = hall.playing.filter(inFilter);
  const ready = hall.ready.filter(inFilter);
  const done = state.matches.filter((m) => m.status === "done" && m.walkover !== 2 && inFilter(m))
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? "")).map((m) => e.matchView(state, m.id));
  const found = query.trim() ? e.search(state, query) : null;
  const picked = table ? hall.playing.find((m) => m.table_no === table) ?? null : null;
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
    <div className={`${helper ? "" : WIDE} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="flex gap-3 text-sm">
            {!helper && <Link href={`/tournaments/${id}`} className="text-slate-500 hover:text-brand">← {t("beheer")}</Link>}
            <a href={`/t/${tv.public_token}`} target="_blank" rel="noreferrer" className="text-slate-500 hover:text-brand">{t("livePage")} ↗</a>
            {!helper && <Link href={`/tournaments/${id}/print?what=slips${seriesFilter ? `&s=${seriesFilter}` : ""}`} className="text-slate-500 hover:text-brand">{t("printSlips")}</Link>}
            {!helper && <Link href={`/tournaments/${id}/print?what=playing`} className="text-slate-500 hover:text-brand">{t("printPlaying")}</Link>}
          </span>
          <h1 className="page-title">{tv.name}</h1>
          {helper && <p className="text-sm text-slate-600">{t("helperIntro", { name: helper.name })}</p>}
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
          <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("search")} aria-label={t("search")} className="input w-full py-1 text-sm sm:w-72" />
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
        <TournamentSearchResults people={found.people} matches={found.matches} t={st} onEnter={(m) => setEntry(m)}
          onSeries={(id) => { setSeriesFilter(id); setTab("groups"); setQuery(""); }} onClose={() => setQuery("")} />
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
            <HallPlan tables={tv.tables} playing={hall.playing} now={now} t={ct} selected={table}
              onSelect={(n) => setTable(table === n ? null : n)} dim={(m) => !inFilter(m)} />
            {picked && (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                <MatchCard m={picked} t={ct} now={now} actions={<>
                  <button className="btn-primary px-3 py-1" onClick={() => setEntry(picked)}>{t("enter")}</button>
                  {!helper && <button className="btn-secondary px-3 py-1" onClick={() => { act({ id: newId(), kind: "uncall", match_id: picked.id }); setTable(null); }}>{t("uncall")}</button>}
                  {!helper && <Link href={`/tournaments/${id}/print?what=match&m=${picked.id}`} className="btn-secondary px-3 py-1">{t("slip")}</Link>}
                </>} />
              </div>
            )}
            {table && !picked && !helper && (
              <div className="card flex flex-col gap-2">
                <h2>{ct("freeTitle", { n: table })}</h2>
                <ul className="flex flex-col divide-y divide-slate-100">
                  {ready.filter((m) => !m.blocked.length && !m.wait).slice(0, 6).map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span><b>{m.player1?.name} – {m.player2?.name}</b> <span className="text-slate-500">· {m.series} · {m.stage} · {t("matchNo", { number: m.number })}</span></span>
                      <button className="btn-primary px-3 py-1 text-sm" onClick={() => { act({ id: newId(), kind: "call", match_id: m.id, table }); }}>{ct("callHere")}</button>
                    </li>
                  ))}
                  {!ready.some((m) => !m.blocked.length && !m.wait) && <li className="py-2 text-sm text-slate-600">{ct("noReady")}</li>}
                </ul>
              </div>
            )}
          </section>
      )}

      {tab === "ready" && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">{t("freeTables", { tables: hall.free.join(", ") || "–" })}</p>
            {!helper && <button className="btn-secondary px-3 py-1" onClick={() => act({ id: newId(), kind: "fill" })}>{t("fill")}</button>}
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {ready.map((m) => (
              <MatchCard key={m.id} m={m} t={ct} note={m.blocked.length ? t("stillPlaying", { names: m.blocked.join(", ") }) : m.wait} actions={<>
                {!helper && <CallForm free={hall.free} preferred={m.group_table} t={t} onCall={(n) => act({ id: newId(), kind: "call", match_id: m.id, table: n })} />}
                <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setEntry(m)}>{t("enter")}</button>
              </>} />
            ))}
          </div>
          {!ready.length && <p className="text-sm text-slate-600">{t("noneReady")}</p>}
        </section>
      )}

      {tab === "done" && (
        <section className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {done.map((m) => (
              <MatchCard key={m.id} m={m} t={ct} actions={m.player1 && m.player2 ? <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setEntry(m)}>{t("change")}</button> : null} />
            ))}
          </div>
          {!done.length && <p className="text-sm text-slate-600">{t("noneDone")}</p>}
        </section>
      )}

      {tab === "groups" && state.groups.length > 0 && !helper && (
        <div className="flex justify-end">
          <Link href={`/tournaments/${id}/print?what=slips&part=groups${seriesFilter ? `&s=${seriesFilter}` : ""}`} className="btn-secondary px-3 py-1 text-sm">{t("slipsAllGroups")}</Link>
        </div>
      )}
      {tab === "groups" && (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {!state.groups.length && <p className="text-sm text-slate-600">{t("noGroups")}</p>}
          {series.filter((s) => !seriesFilter || s.id === seriesFilter).flatMap((s) => e.seriesView(state, s.id).groups.map((g) => (
            <GroupCard key={g.id} g={g} series={s.name} t={ct} onMatch={(m) => setEntry(m)} enterLabel={t("enter")} changeLabel={t("change")}
              actions={helper ? null : <Link href={`/tournaments/${id}/print?what=slips&g=${g.id}`} className="btn-secondary px-3 py-1 text-sm">{t("slipsGroup")}</Link>} />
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
                  {!helper && <Link href={`/tournaments/${id}/print?what=slips&part=knockout&s=${s.id}`} className="btn-secondary px-3 py-1 text-sm">{t("slipsKnockout")}</Link>}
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
          onUmpire={helper ? null : (u) => act({ id: newId(), kind: "umpire", match_id: entry.id, ...u })}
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
  m: e.MatchView; umpires: ReturnType<typeof e.umpireOptions>; onUmpire: ((u: { entry_id?: string; name?: string; auto?: boolean }) => void) | null;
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
      e.validateSets(list, m.best_of, m.handicap);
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
        {m.handicap && <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">{t("handicapHelp", { a: m.handicap[0], b: m.handicap[1] })}</p>}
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
        {m.status !== "done" && onUmpire && (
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
