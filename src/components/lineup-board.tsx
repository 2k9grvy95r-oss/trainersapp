"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { saveWeekLineups } from "@/app/(app)/club/actions";
import {
  byIndex, canLineUp, indexOf, lineupWarnings, playedCount, playerProblem, reserves, ruleProblem, ruleWarnings, sameRound, weekProgress,
  type BoardMatch, type BoardPlayer, type Category, type InterclubBoard, type Warning,
} from "@/lib/club";
import { ruleOfWarning } from "@/lib/rules";
import { RuleLink } from "./rule-link";

type Edit = { players: (string | null)[]; note: string };
type Slot = { match: string; index: number };
type Drag = { player: string; from: Slot | null; x: number; y: number };

const DRAG_START = 5; // pixels before a press becomes a drag
const EDGE = 90; // the page scrolls when dragging this close to the top or bottom

function placesOf(m: BoardMatch): (string | null)[] {
  const n = Math.max(m.size, ...m.lineup.map((l) => l.position));
  return Array.from({ length: n }, (_, i) => m.lineup.find((l) => l.position === i + 1)?.player ?? null);
}

function Bar({ label, done, total }: { label: string; done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="flex flex-1 flex-col gap-1">
      <span className="text-xs text-slate-600">{label}</span>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full ${pct === 100 ? "bg-emerald-600" : "bg-amber-500"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// The lineups of one competition week on one screen. With a mouse the interclubleider drags players from the
// list to a place, or from place to place (they swap). On a phone, or with the keyboard, a tap on
// a place opens the list of players for that place. Nothing is stored until "Opslaan".
export function LineupBoard({ club, server, fixed, category }: {
  club: string; server: InterclubBoard; fixed: { team_id: string; player_id: string }[]; category: Category;
}) {
  const t = useTranslations("interclub");
  const tf = useTranslations("flash");
  const format = useFormatter();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [search, setSearch] = useState("");
  const [onlyFree, setOnlyFree] = useState(true);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null); // "match:index", or "pool"
  const [picking, setPicking] = useState<Slot | null>(null);
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null);
  const [busy, startTransition] = useTransition();

  // The board as it looks now: what is stored, with the unsaved changes on top.
  const board = useMemo<InterclubBoard>(() => ({
    ...server,
    matches: server.matches.map((m) => {
      const e = edits[m.id];
      if (!e) return m;
      const status = new Map(m.lineup.map((l) => [l.player, l.status]));
      return {
        ...m,
        note: e.note || null,
        lineup: e.players.flatMap((player, i) => (player ? [{ player, position: i + 1, status: status.get(player) ?? ("pending" as const) }] : [])),
      };
    }),
  }), [server, edits]);
  const players = useMemo(() => [...board.players].sort(byIndex(category)), [board.players, category]);
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const matchOf = (id: string) => board.matches.find((m) => m.id === id)!;
  const placedIn = (player: string) => board.matches.filter((m) => m.lineup.some((l) => l.player === player));
  const dirty = Object.keys(edits);
  const progress = weekProgress(board);
  const toPublish = board.matches.filter((m) => !m.published && m.lineup.length >= m.size).map((m) => m.id);
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  // Change places in one or more matches at once; a match that is back as stored is no longer an edit.
  const change = useCallback((fn: (places: Map<string, (string | null)[]>) => void) => {
    setResult(null);
    setEdits((old) => {
      const places = new Map(server.matches.map((m) => [m.id, [...(old[m.id]?.players ?? placesOf(m))]]));
      fn(places);
      const next: Record<string, Edit> = {};
      for (const m of server.matches) {
        const list = places.get(m.id)!;
        const note = old[m.id]?.note ?? m.note ?? "";
        if (note !== (m.note ?? "") || JSON.stringify(list) !== JSON.stringify(placesOf(m))) next[m.id] = { players: list, note };
      }
      return next;
    });
  }, [server]);

  const setNote = (m: BoardMatch, note: string) => {
    const stored = server.matches.find((x) => x.id === m.id)!;
    setResult(null);
    setEdits((old) => {
      const list = old[m.id]?.players ?? placesOf(stored);
      const next = { ...old, [m.id]: { players: list, note } };
      if (note === (stored.note ?? "") && JSON.stringify(list) === JSON.stringify(placesOf(stored))) delete next[m.id];
      return next;
    });
  };

  // Put a player on a place. Whoever was there swaps with them, or goes back to the list. A player
  // plays once per round, so any other place in the same round becomes free.
  const place = useCallback((player: string, to: Slot, from: Slot | null) => {
    change((places) => {
      const target = places.get(to.match)!;
      const there = target[to.index];
      if (there === player) return;
      const inside = target.indexOf(player);
      const source = from ?? (inside >= 0 ? { match: to.match, index: inside } : null);
      const m = server.matches.find((x) => x.id === to.match)!;
      for (const o of server.matches) {
        if (o.id !== m.id && !sameRound(m, o)) continue;
        const list = places.get(o.id)!;
        list.forEach((p, i) => { if (p === player) list[i] = null; });
      }
      if (source) {
        const list = places.get(source.match)!;
        list[source.index] = there && (source.match === to.match || !list.includes(there)) ? there : null;
      }
      target[to.index] = player;
    });
  }, [change, server]);
  const clear = useCallback((s: Slot) => change((places) => { places.get(s.match)![s.index] = null; }), [change]);

  const fillFixed = (m: BoardMatch) => {
    const busyElsewhere = new Set(board.matches.filter((o) => o.id !== m.id && sameRound(m, o)).flatMap((o) => o.lineup.map((l) => l.player)));
    const here = new Set(m.lineup.map((l) => l.player));
    const list = players.filter((p) => fixed.some((f) => f.team_id === m.team_id && f.player_id === p.id) && canLineUp(p, m) && !busyElsewhere.has(p.id) && !here.has(p.id));
    // Strongest first; a player whose index does not allow the place is skipped.
    change((places) => {
      const target = places.get(m.id)!;
      const left = [...list];
      target.forEach((p, i) => {
        if (p) return;
        const k = left.findIndex((x) => !ruleProblem(board, m, i + 1, x));
        if (k >= 0) target[i] = left.splice(k, 1)[0].id;
      });
    });
  };
  const canFill = (m: BoardMatch) => m.lineup.length < m.size && fixed.some((f) => {
    const p = f.team_id === m.team_id ? byId.get(f.player_id) : undefined;
    return !!p && canLineUp(p, m) && !placedIn(p.id).some((o) => o.id === m.id || sameRound(m, o))
      && (edits[m.id]?.players ?? placesOf(m)).some((x, i) => !x && !ruleProblem(board, m, i + 1, p));
  });
  // Within the team from strong to weak, empty places last.
  const sortTeam = (m: BoardMatch) => change((places) => {
    const target = places.get(m.id)!;
    const sorted = target.flatMap((id) => byId.get(id ?? "") ?? []).sort(byIndex(category)).map((p) => p.id);
    target.forEach((_, i) => { target[i] = sorted[i] ?? null; });
  });

  const save = (ids: string[], publish: string[]) => {
    const wrong = publish.map(matchOf).filter((m) => ruleWarnings(board, m).length > 0).map((m) => m.team ?? "");
    if (wrong.length && !window.confirm(t("publishWrong", { teams: wrong.join(", ") }))) return;
    const lineups = ids.filter((id) => edits[id]).map((id) => ({ event: id, players: edits[id].players, note: edits[id].note }));
    startTransition(async () => {
      const key = await saveWeekLineups({ club, lineups, publish }).catch(() => "error");
      const ok = key === "saved" || key === "lineupPublished";
      startTransition(() => {
        setResult({ key, ok });
        if (ok) setEdits((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !ids.includes(id))));
      });
    });
  };

  // --- Dragging with the mouse (or a pen). Touch keeps scrolling the page; there a tap is used. ---
  const suppressClick = useRef(false);
  const press = (e: React.PointerEvent, player: string, from: Slot | null) => {
    if (e.pointerType === "touch" || e.button !== 0 || busy) return;
    const start = { x: e.clientX, y: e.clientY };
    let active = false;
    let point = start;
    let frame = 0;
    const targetAt = () => {
      const el = document.elementFromPoint(point.x, point.y);
      return el?.closest<HTMLElement>("[data-slot]")?.dataset.slot ?? (el?.closest("[data-pool]") ? "pool" : null);
    };
    const scroll = () => {
      if (point.y < EDGE) window.scrollBy(0, -12);
      else if (point.y > window.innerHeight - EDGE) window.scrollBy(0, 12);
      setOver(targetAt());
      frame = requestAnimationFrame(scroll);
    };
    const move = (ev: PointerEvent) => {
      point = { x: ev.clientX, y: ev.clientY };
      if (!active) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < DRAG_START) return;
        active = true;
        document.body.style.userSelect = "none";
        frame = requestAnimationFrame(scroll);
      }
      ev.preventDefault();
      setDrag({ player, from, ...point });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key);
      cancelAnimationFrame(frame);
      document.body.style.userSelect = "";
      setDrag(null);
      setOver(null);
    };
    const up = () => {
      if (active) {
        // The click that follows the drop must not open the list of players.
        suppressClick.current = true;
        setTimeout(() => { suppressClick.current = false; }, 0);
        const target = targetAt();
        if (target === "pool" && from) clear(from);
        else if (target && target !== "pool") {
          const [match, index] = target.split(":");
          place(player, { match, index: Number(index) }, from);
        }
      }
      stop();
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") stop(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key);
  };

  // Leaving with unsaved changes asks first, also for links inside the app.
  const unsaved = dirty.length > 0;
  const leaveText = t("unsavedLeave");
  useEffect(() => {
    if (!unsaved) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a[href]");
      if (a && !window.confirm(leaveText)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, [unsaved, leaveText]);

  const warnText = (w: Warning) =>
    w.kind === "recreational" || w.kind === "reserveLimit" || w.kind === "dual" || w.kind === "cupSquad" || w.kind === "cupOther" ? t(`warn_${w.kind}`, w) :
    w.kind === "place" ? t("warn_place", w)
      : w.kind === "higher" ? t("warn_higher", w)
      : w.kind === "order" ? t("warn_order", w)
      : w.kind === "noIndex" ? t("warn_noIndex", w)
      : w.kind === "tooFew" ? t("warn_tooFew", w)
      : t(`warn_${w.kind}`, { player: "player" in w ? w.player : "", have: "have" in w ? w.have : 0, need: "need" in w ? w.need : 0, other: "other" in w ? w.other : "" });
  const label = (p: BoardPlayer | undefined) => (p ? `${p.name}${p.ranking ? ` (${p.ranking})` : ""}` : "?");
  const matchesSearch = (p: BoardPlayer, q: string) => label(p).toLowerCase().includes(q.trim().toLowerCase());
  const pool = players.filter((p) => p.affiliated !== false && matchesSearch(p, search) && (!onlyFree || placedIn(p.id).length === 0));
  const dragged = drag ? byId.get(drag.player) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <section className="card flex flex-col gap-3 text-sm">
        <div className="flex flex-col gap-3 sm:flex-row">
          <Bar label={t("progressLineup", { done: progress.full, total: progress.matches })} done={progress.full} total={progress.matches} />
          <Bar label={t("progressConfirm", { done: progress.yes, total: progress.slots, no: progress.no })} done={progress.yes} total={progress.slots} />
        </div>
        {toPublish.length > 0 && (
          <button type="button" disabled={busy} onClick={() => save(toPublish, toPublish)} className="btn-primary self-start">
            {t("publishWeek", { count: toPublish.length })}
          </button>
        )}
        <p className="hidden text-xs text-slate-500 lg:block">{t("dragHelp")}</p>
        <p className="text-xs text-slate-500 lg:hidden">{t("tapHelp")}</p>
      </section>

      {result && (
        <p role={result.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${result.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
          {tf(result.key)}
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <aside
          data-pool
          aria-label={t("poolTitle")}
          className={`card sticky top-20 hidden max-h-[calc(100dvh-7rem)] flex-col gap-2 text-sm lg:flex ${over === "pool" && drag?.from ? "ring-2 ring-brand" : ""}`}
        >
          <h2>{t("poolTitle")} ({pool.length})</h2>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlayer")} aria-label={t("searchPlayer")} className="input py-1.5 text-sm" />
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} />
            {t("onlyFree")}
          </label>
          <ul className="-mx-1 flex flex-col gap-1 overflow-y-auto px-1 py-0.5">
            {pool.map((p) => {
              const at = placedIn(p.id);
              const out = board.matches.length > 0 && board.matches.every((m) => playerProblem(p, m));
              const reason = out ? playerProblem(p, board.matches[0]) : null;
              return (
                <li
                  key={p.id}
                  data-player={p.id}
                  onPointerDown={(e) => press(e, p.id, null)}
                  className={`cursor-grab rounded-lg px-2 py-1.5 ring-1 ring-slate-200 select-none hover:ring-brand ${out ? "bg-slate-50 text-slate-400" : "bg-white"} ${drag?.player === p.id ? "opacity-40" : ""}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="shrink-0 text-xs font-semibold text-slate-500">{p.ranking}{indexOf(p, category) !== null && ` · ${t("index", { n: indexOf(p, category)! })}`}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {reason ? t(`problem_${reason}`) : at.length ? t("nowAt", { team: at.map((m) => m.team ?? "").join(", ") }) : t("playedTotal", { n: playedCount(p).total })}
                  </div>
                </li>
              );
            })}
            {!pool.length && <li className="text-xs text-slate-500">{t("nobodyFound")}</li>}
          </ul>
        </aside>

        <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {board.matches.map((m) => {
            const warnings = lineupWarnings(board, m);
            const res = reserves(board, m);
            const places = edits[m.id]?.players ?? placesOf(m);
            const changed = !!edits[m.id];
            const problem = dragged ? playerProblem(dragged, m) : null;
            // While dragging: which places the index does not allow for this player.
            const barred = places.map((_, i) => (dragged ? ruleProblem(board, m, i + 1, dragged) : null));
            const barredAll = barred.every(Boolean) ? barred[0] : null;
            const rules = new Set<Warning["kind"]>(["tooFew", "recreational", "reserveLimit", "dual", "place", "higher", "order", "noIndex", "cupSquad", "cupOther"]);
            const wrong = warnings.filter((w) => rules.has(w.kind));
            const notes = warnings.filter((w) => !rules.has(w.kind));
            return (
              <section key={m.id} aria-label={m.team ?? ""} className={`card flex flex-col gap-2 text-sm ${dragged ? (problem || barredAll ? "ring-2 ring-amber-400" : "ring-2 ring-emerald-400") : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate">{m.team}</h2>
                    <div className="truncate text-slate-600">– {m.opponent}</div>
                  </div>
                  <span className={`chip shrink-0 text-xs ${changed ? "bg-amber-100 text-amber-900" : m.published ? "bg-emerald-600 text-white" : ""}`}>
                    {changed ? t("changed") : m.published ? t("published") : t("draft")}
                  </span>
                </div>
                {/* While dragging, the reason replaces the date: an extra line would move the places under the mouse. */}
                <div className={`truncate text-xs ${problem || barredAll ? "font-medium text-amber-800" : "text-slate-500"}`}>
                  {problem && dragged
                    ? t("dragProblem", { player: dragged.name, reason: t(`problem_${problem}`) })
                    : barredAll && dragged
                    ? t("dragProblem", { player: dragged.name, reason: t(`problem_${barredAll.kind}`) })
                    : `${day(m.date)} ${m.time ?? ""} · ${m.is_home ? t("home") : t("away")}${m.score ? ` · ${m.score}` : ""}`}
                </div>
                {!m.team_id && <p className="text-xs text-amber-700">{t("noTeam")}</p>}
                <ol className="flex flex-col gap-1">
                  {places.map((id, i) => {
                    const p = id ? byId.get(id) : undefined;
                    const status = m.lineup.find((l) => l.position === i + 1)?.status;
                    const slot = { match: m.id, index: i };
                    const name = `${m.id}:${i}`;
                    const pc = p ? playedCount(p, m.team) : null;
                    return (
                      <li
                        key={i}
                        data-slot={name}
                        onPointerDown={(e) => { if (id && !(e.target as Element).closest("[data-remove]")) press(e, id, slot); }}
                        className={`flex items-center gap-2 rounded-lg px-2 ring-1 ${
                          over === name ? (barred[i] ? "bg-amber-50 ring-2 ring-amber-500" : "bg-brand/10 ring-2 ring-brand") : barred[i] ? "bg-slate-100 ring-slate-200 opacity-60" : id ? "bg-white ring-slate-200 lg:cursor-grab" : "bg-slate-50 ring-slate-200"
                        } ${drag?.from && drag.from.match === m.id && drag.from.index === i ? "opacity-40" : ""}`}
                      >
                        <span className="w-4 shrink-0 text-right text-xs text-slate-400">{i + 1}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => { if (!suppressClick.current) setPicking(slot); }}
                          aria-label={id ? t("slotFilled", { n: i + 1, player: label(p) }) : t("slotEmpty", { n: i + 1 })}
                          className="flex min-h-10 min-w-0 flex-1 cursor-[inherit] items-center gap-2 text-left select-none lg:min-h-9"
                        >
                          {id ? (
                            <>
                              <span className="flex min-w-0 flex-1 flex-col py-1">
                                <span className={`truncate ${status === "no" ? "text-red-700 line-through" : status === "yes" ? "text-emerald-700" : ""}`}>{p?.name ?? "?"}</span>
                                <span className="truncate text-xs text-slate-500">
                                  {[p?.ranking, indexOf(p, category) !== null && t("index", { n: indexOf(p, category)! }), pc && t("playedShort", { team: pc.team, total: pc.total })].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                              <span className="w-4 shrink-0 text-center">{status === "yes" ? "✓" : status === "no" ? "✗" : "…"}</span>
                            </>
                          ) : (
                            <span className="text-slate-400">{t("choosePlayer")}</span>
                          )}
                        </button>
                        {id && (
                          <button type="button" data-remove disabled={busy} onClick={() => clear(slot)} aria-label={t("removeFrom", { player: label(p) })} className="grid h-8 w-7 shrink-0 place-items-center text-lg leading-none text-slate-400 hover:text-red-700">
                            ×
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {canFill(m) && (
                  <button type="button" disabled={busy} onClick={() => fillFixed(m)} className="self-start text-sm font-medium text-brand">{t("fillFixed")}</button>
                )}
                {wrong.length > 0 && (
                  <div className="flex flex-col gap-1 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-900">
                    <ul>{wrong.map((w, i) => <li key={i}>✗ {warnText(w)} <RuleLink rule={ruleOfWarning(w.kind, m.category)} label={t("rule")} /></li>)}</ul>
                    {wrong.some((w) => w.kind === "order") && (
                      <button type="button" disabled={busy} onClick={() => sortTeam(m)} className="self-start text-sm font-semibold text-brand">{t("sortTeam")}</button>
                    )}
                  </div>
                )}
                {notes.length > 0 && m.lineup.length > 0 && (
                  <ul className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {notes.map((w, i) => <li key={i}>⚠ {warnText(w)}</li>)}
                  </ul>
                )}
                {res.length > 0 && (
                  <p className="text-xs text-slate-600"><span className="font-medium">{t("reserves")}:</span> {res.map(label).join(", ")}</p>
                )}
                <input value={edits[m.id]?.note ?? m.note ?? ""} maxLength={500} onChange={(e) => setNote(m, e.target.value)} placeholder={t("notePlaceholder")} aria-label={t("note")} className="input py-1.5 text-sm" />
                {m.lineup.length > 0 && (!m.published || changed) && (
                  <button type="button" disabled={busy} onClick={() => save([m.id], [m.id])} className="btn-secondary self-start py-1.5 text-sm">
                    {m.published ? t("republish") : t("publish")}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      </div>
      <p className="text-xs text-slate-500">{t("legend")} · {t("playedLegend")}{players.some((p) => indexOf(p, category) !== null) && ` ${t("legendIndex")}`}</p>

      {unsaved && (
        <div className="sticky bottom-24 z-20 flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg lg:bottom-4">
          <span className="mr-auto">{t("unsaved", { count: dirty.length })}</span>
          <button type="button" disabled={busy} onClick={() => setEdits({})} className="rounded-xl px-3 py-2 font-medium hover:bg-white/10">{t("undo")}</button>
          <button type="button" disabled={busy} onClick={() => save(dirty, [])} className="btn-primary">{t("save")}</button>
        </div>
      )}

      {drag && dragged && (
        <div className="pointer-events-none fixed z-50 rounded-lg bg-white px-3 py-2 text-sm font-semibold shadow-xl ring-2 ring-brand" style={{ left: drag.x + 10, top: drag.y + 6 }}>
          {label(dragged)}
        </div>
      )}

      {picking && (
        <Picker
          match={matchOf(picking.match)}
          index={picking.index}
          current={(edits[picking.match]?.players ?? placesOf(matchOf(picking.match)))[picking.index]}
          players={players}
          board={board}
          onPick={(id) => { place(id, picking, null); setPicking(null); }}
          onClear={() => { clear(picking); setPicking(null); }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

// The players for one place: who can play first, the others below with the reason.
function Picker({ match, index, current, players, board, onPick, onClear, onClose }: {
  match: BoardMatch; index: number; current: string | null; players: BoardPlayer[]; board: InterclubBoard;
  onPick: (id: string) => void; onClear: () => void; onClose: () => void;
}) {
  const t = useTranslations("interclub");
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const teamAt = (id: string) => board.matches.find((m) => (m.id === match.id || sameRound(m, match)) && m.lineup.some((l) => l.player === id));
  const list = players
    .filter((p) => p.id !== current && p.affiliated !== false && `${p.name} ${p.ranking ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))
    .map((p) => ({ p, problem: playerProblem(p, match) ?? ruleProblem(board, match, index + 1, p)?.kind ?? null, at: teamAt(p.id) }));
  // Free players first, then those who already play in another team, then who cannot play.
  const group = (x: (typeof list)[number]) => (x.problem ? 2 : x.at ? 1 : 0);
  list.sort((a, b) => group(a) - group(b));
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      aria-label={t("pickTitle", { team: match.team ?? "", n: index + 1 })}
      className="m-auto mb-0 max-h-[80dvh] w-full max-w-md rounded-t-2xl bg-white p-0 shadow-xl backdrop:bg-slate-900/40 sm:mb-auto sm:rounded-2xl"
    >
      <div className="flex max-h-[80dvh] flex-col gap-2 p-4 text-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">{t("pickTitle", { team: match.team ?? "", n: index + 1 })}</h2>
          <button type="button" onClick={() => ref.current?.close()} className="chip">{t("close")}</button>
        </div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlayer")} aria-label={t("searchPlayer")} className="input py-1.5" />
        {current && <button type="button" onClick={onClear} className="btn-secondary self-start py-1.5">{t("clearSlot")}</button>}
        <ul className="flex flex-col overflow-y-auto">
          {list.map(({ p, problem, at }) => {
            const pc = playedCount(p, match.team);
            return (
              <li key={p.id} className="border-t border-slate-100 first:border-0">
                <button type="button" onClick={() => onPick(p.id)} className={`flex min-h-11 w-full items-center justify-between gap-2 px-1 text-left hover:bg-slate-50 ${problem ? "text-slate-400" : ""}`}>
                  <span className="truncate font-medium">{p.name}{p.ranking ? ` (${p.ranking})` : ""}{indexOf(p, match.category) !== null && <span className="font-normal text-slate-500"> · {t("index", { n: indexOf(p, match.category)! })}</span>}</span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {problem
                      ? `⚠ ${t(`problem_${problem}`)}`
                      : at
                        ? t("nowAt", { team: at.team ?? "" })
                        : `${match.id in p.availability && p.availability[match.id] === "yes" ? `${t("canPlay")} · ` : ""}${t("playedShort", { team: pc.team, total: pc.total })}`}
                  </span>
                </button>
              </li>
            );
          })}
          {!list.length && <li className="text-slate-500">{t("nobodyFound")}</li>}
        </ul>
      </div>
    </dialog>
  );
}
