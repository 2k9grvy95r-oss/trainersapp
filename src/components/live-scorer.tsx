"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import { deleteLiveGame } from "@/app/(app)/live/actions";
import { scoreFromPoints, validSet } from "@/lib/live";
import { changeEnds, firstOfSet, serviceAt, startingSet, timeoutLeft, type Service, type Side, type Who } from "@/lib/live-service";

export type GameInfo = {
  id: string;
  event_id: string;
  event_name: string;
  player_name: string;
  opponent_name: string | null;
  table_no: number | null;
  best_of: number;
  points: string;
  status: "live" | "done";
  can_enter: boolean;
  updated_by: string | null;
  doubles: boolean;
  /** The names of both players of a pair; the second one is empty in singles. */
  us: [string, string | null];
  them: [string | null, string | null];
} & Notes;

// What the umpire notes besides the points (public.live_umpire).
type Notes = {
  first_server: Side | null;
  set_servers: string;
  first_receiver: Who;
  timeout_us_at: string | null;
  timeout_them_at: string | null;
};
const notesOf = (g: Notes): Notes => ({
  first_server: g.first_server, set_servers: g.set_servers, first_receiver: g.first_receiver,
  timeout_us_at: g.timeout_us_at, timeout_them_at: g.timeout_them_at,
});

type Action = { kind: "w" | "l" | "undo" } | { kind: "set"; us: number; them: number };

// The scoring screen at the table: tap the player who won the point. Each tap is shown at
// once and saved in order; followers see it through Realtime. Without rights to enter it
// is a big live scoreboard. The screen also helps the umpire: who serves, when to change ends
// and the one time-out per side.
export function LiveScorer({ url, anonKey, initial }: { url: string; anonKey: string; initial: GameInfo }) {
  const t = useTranslations("live");
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const [points, setPoints] = useState(initial.points);
  const [by, setBy] = useState(initial.updated_by);
  const [notes, setNotes] = useState<Notes>(() => notesOf(initial));
  const [error, setError] = useState(false);
  const [typing, setTyping] = useState(false);
  const [us, setUs] = useState("");
  const [them, setThem] = useState("");
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const s = scoreFromPoints(points, initial.best_of);
  const canTap = initial.can_enter && !s.finished;
  const opponent = initial.opponent_name || t("opponentShort");
  const service = (first: Side | null) =>
    serviceAt(points, initial.best_of, { doubles: initial.doubles, first, servers: notes.set_servers, receiver: notes.first_receiver });
  const serving = service(notes.first_server);
  const ends = changeEnds(points, initial.best_of);
  // The first name is enough on the button; an opponent is typed as one text ("Peeters Jan (C2)").
  const person = (side: Side, who: Who) => (side === "w" ? initial.us : initial.them)[who]?.split(" (")[0] || t(who === 0 ? "firstPlayer" : "secondPlayer");

  // Points tapped elsewhere (a second phone, or tags of the match) come in live.
  useEffect(() => {
    const channel = supabase
      .channel(`live-game-${initial.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "live_game", filter: `id=eq.${initial.id}` },
        (msg) => {
          if (pending.current > 0) return; // our own taps are still on their way
          const row = msg.new as { points?: string } & Notes;
          if (typeof row.points !== "string") return;
          setPoints(row.points);
          setNotes(notesOf(row));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, initial.id]);

  function send(a: Action) {
    // Shown at once, saved one after the other so the order stays right.
    setError(false);
    setPoints((p) => {
      if (a.kind === "undo") return p.slice(0, -1);
      if (a.kind === "set") {
        const cur = scoreFromPoints(p, initial.best_of);
        const lo = Math.min(a.us, a.them);
        return p.slice(0, p.length - (cur.curUs + cur.curThem)) + "wl".repeat(lo) + (a.us > a.them ? "w" : "l").repeat(Math.abs(a.us - a.them));
      }
      return p + a.kind;
    });
    pending.current++;
    queue.current = queue.current.then(async () => {
      const { data, error: err } = await supabase.rpc("live_point", {
        p_game: initial.id,
        p_action: a.kind,
        ...(a.kind === "set" ? { p_us: a.us, p_them: a.them } : {}),
      });
      pending.current--;
      if (err) {
        setError(true);
      } else if (pending.current === 0 && data) {
        setPoints((data as { points: string }).points);
        setBy(null);
      }
    });
  }

  // The notes of the umpire: shown at once, saved in the same queue as the points.
  function note(change: Partial<Notes>, action: string, value: string, set?: number) {
    setError(false);
    setNotes((n) => ({ ...n, ...change }));
    pending.current++;
    queue.current = queue.current.then(async () => {
      const { data, error: err } = await supabase.rpc("live_umpire", {
        p_game: initial.id, p_action: action, p_value: value, ...(set ? { p_set: set } : {}),
      });
      pending.current--;
      if (err) setError(true);
      else if (pending.current === 0 && data) setNotes(notesOf(data as Notes));
    });
  }
  // "Who serves now?" can be answered at any score: the first server of the first set follows from it.
  const servesNow = (side: Side) => {
    const first: Side = service("w")?.side === side ? "w" : "l";
    note({ first_server: first }, "first", first);
  };

  function typeSet(e: React.FormEvent) {
    e.preventDefault();
    const a = Number(us);
    const b = Number(them);
    if (!validSet(a, b)) {
      setError(true);
      return;
    }
    send({ kind: "set", us: a, them: b });
    setTyping(false);
    setUs("");
    setThem("");
  }

  return (
    <div className="-mx-4 -mt-2 flex min-h-[calc(100dvh-9rem)] flex-col gap-3 bg-slate-900 p-4 text-white">
      <div className="flex items-center justify-between gap-2 text-sm">
        <Link href={`/live/${initial.event_id}`} className="text-teal-300">‹ {t("back")}</Link>
        {initial.can_enter && (
          <Link href="/tactics/new" className="shrink-0 rounded-lg bg-slate-800 px-2.5 py-1 text-teal-300">{t("tacticBoard")}</Link>
        )}
        <span className="truncate text-xs text-slate-400">
          {[initial.table_no ? t("tableN", { n: initial.table_no }) : null, initial.event_name].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="flex flex-wrap justify-center gap-2 text-sm text-slate-300">
        {s.sets.map((x, i) => (
          <span key={i} className="rounded-lg bg-slate-800 px-2.5 py-1">{x}</span>
        ))}
        {!s.finished && (
          <span className="rounded-lg bg-slate-700 px-2.5 py-1 font-bold text-white">{t("setN", { n: s.sets.length + 1 })}</span>
        )}
      </div>
      <div className="text-center text-sm text-slate-400" aria-live="polite">
        {s.finished
          ? t(s.setsUs > s.setsThem ? "gameWon" : "gameLost", { us: s.setsUs, them: s.setsThem })
          : t("setsScore", { us: s.setsUs, them: s.setsThem })}
      </div>

      {ends && (
        <p role="status" className="rounded-2xl bg-amber-400 px-3 py-2 text-center text-base font-extrabold text-slate-900">
          ⇄ {t(ends === "five" ? "changeEndsFive" : "changeEnds")}
        </p>
      )}
      {canTap && <ServiceChoice points={points} game={initial} notes={notes} person={person} opponent={opponent} servesNow={servesNow} note={note} />}

      <div className="grid flex-1 grid-cols-2 gap-3">
        {[
          { side: "w" as const, name: initial.player_name, score: s.curUs, cls: "bg-brand" },
          { side: "l" as const, name: opponent, score: s.curThem, cls: "bg-slate-700" },
        ].map((b) => ({ ...b, serve: <ServiceMark side={b.side} serving={serving} doubles={initial.doubles} person={person} /> })).map((b) =>
          canTap ? (
            <button
              key={b.side}
              type="button"
              onClick={() => send({ kind: b.side })}
              className={`${b.cls} flex min-h-44 flex-col items-center justify-center gap-1 py-3 rounded-[1.75rem] active:scale-[0.98]`}
              aria-label={t("pointFor", { name: b.name })}
            >
              <span className="px-2 text-center text-base font-bold">{b.name}</span>
              <span className="text-8xl leading-none font-black tabular-nums">{b.score}</span>
              {b.serve}
              <span className="text-sm opacity-80">{t("tap")}</span>
            </button>
          ) : (
            <div key={b.side} className={`${b.cls} flex min-h-44 flex-col items-center justify-center gap-1 py-3 rounded-[1.75rem]`}>
              <span className="px-2 text-center text-base font-bold">{b.name}</span>
              <span className="text-8xl leading-none font-black tabular-nums">{s.finished ? (b.side === "w" ? s.setsUs : s.setsThem) : b.score}</span>
              {b.serve}
            </div>
          ),
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <TimeOut startedAt={notes.timeout_us_at} name={initial.player_name} canEnter={canTap}
          start={() => note({ timeout_us_at: new Date().toISOString() }, "timeout", "w")} undo={() => note({ timeout_us_at: null }, "timeout_undo", "w")} />
        <TimeOut startedAt={notes.timeout_them_at} name={opponent} canEnter={canTap}
          start={() => note({ timeout_them_at: new Date().toISOString() }, "timeout", "l")} undo={() => note({ timeout_them_at: null }, "timeout_undo", "l")} />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 px-3 py-2 text-sm">{t("saveError")}</p>
      )}

      {initial.can_enter && (
        <div className="flex gap-2.5">
          <button type="button" onClick={() => send({ kind: "undo" })} disabled={points.length === 0}
            className="min-h-12 flex-1 rounded-2xl bg-slate-800 text-base disabled:opacity-40">
            ↶ {t("undo")}
          </button>
          {!s.finished && (
            <button type="button" onClick={() => setTyping((v) => !v)} className="min-h-12 flex-1 rounded-2xl bg-slate-800 text-base">
              {t("typeSet")}
            </button>
          )}
        </div>
      )}

      {typing && (
        <form onSubmit={typeSet} className="flex items-end gap-2 rounded-2xl bg-slate-800 p-3">
          <label className="flex flex-1 flex-col gap-1 text-xs text-slate-300">
            {initial.player_name}
            <input value={us} onChange={(e) => setUs(e.target.value)} type="number" min={0} max={99} inputMode="numeric" required
              className="rounded-xl bg-white px-3 py-2 text-base text-slate-900" />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-xs text-slate-300">
            {opponent}
            <input value={them} onChange={(e) => setThem(e.target.value)} type="number" min={0} max={99} inputMode="numeric" required
              className="rounded-xl bg-white px-3 py-2 text-base text-slate-900" />
          </label>
          <button className="min-h-11 rounded-xl bg-teal-500 px-4 font-bold text-slate-900">{t("saveSet")}</button>
        </form>
      )}

      <p className="text-center text-xs text-slate-400">
        {initial.can_enter ? t("autoNote") : by ? t("enteredBy", { name: by }) : t("followNote")}
        {initial.can_enter && <> <Link href="/rules#service" className="underline">{t("serviceRules")}</Link></>}
      </p>

      {initial.can_enter && (
        <details className="text-center text-xs text-slate-400">
          <summary className="cursor-pointer">{t("deleteGame")}</summary>
          <form action={deleteLiveGame} data-confirm className="mt-2">
            <input type="hidden" name="game_id" value={initial.id} />
            <input type="hidden" name="event_id" value={initial.event_id} />
            <button className="rounded-xl bg-red-700 px-4 py-2 text-sm font-bold text-white">{t("deleteConfirm")}</button>
          </form>
        </details>
      )}
    </div>
  );
}

const choice = "min-h-11 min-w-0 flex-1 truncate rounded-xl px-3 text-sm font-bold";

/** Asks who serves: the side, and in doubles at the start of a set also which player of the pair. */
function ServiceChoice({ points, game, notes, person, opponent, servesNow, note }: {
  points: string; game: GameInfo; notes: Notes; person: (side: Side, who: Who) => string; opponent: string;
  servesNow: (side: Side) => void; note: (change: Partial<Notes>, action: string, value: string, set?: number) => void;
}) {
  const t = useTranslations("live");
  if (!notes.first_server) {
    return (
      <Ask label={t("whoServes")}>
        <button type="button" className={`${choice} bg-white text-slate-900`} onClick={() => servesNow("w")}>{game.player_name}</button>
        <button type="button" className={`${choice} bg-white text-slate-900`} onClick={() => servesNow("l")}>{opponent}</button>
      </Ask>
    );
  }
  const set = startingSet(points, game.best_of);
  if (set === null) return null;
  const side = firstOfSet(set, notes.first_server);
  const receiving: Side = side === "w" ? "l" : "w";
  const server = notes.set_servers[set] === "1" ? 1 : 0;
  const names = (of: Side, chosen: number, pick: (w: Who) => void) => ([0, 1] as const).map((w) => (
    <button key={w} type="button" aria-pressed={chosen === w} onClick={() => pick(w)}
      className={`${choice} ${chosen === w ? "bg-white text-slate-900" : "bg-slate-700 text-white"}`}>{person(of, w)}</button>
  ));
  return (
    <div className="flex flex-col gap-2">
      {game.doubles && (
        <Ask label={t("firstServer")}>
          {names(side, server, (w) => note({ set_servers: notes.set_servers.padEnd(set + 1, "0").slice(0, set) + w + notes.set_servers.slice(set + 1) }, "server", String(w), set + 1))}
        </Ask>
      )}
      {game.doubles && set === 0 && (
        <Ask label={t("firstReceiver")}>{names(receiving, notes.first_receiver, (w) => note({ first_receiver: w }, "receiver", String(w)))}</Ask>
      )}
      <button type="button" className="self-center text-xs text-teal-300 underline" onClick={() => note({ first_server: null }, "first", "")}>
        {t("changeServer")}
      </button>
    </div>
  );
}

function Ask({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5 rounded-2xl bg-slate-800 p-2.5">
      <span className="text-center text-xs text-slate-300">{label}</span>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

/** The ball at the side that serves; in doubles with the names of the server and the receiver. */
function ServiceMark({ side, serving, doubles, person }: { side: Side; serving: Service | null; doubles: boolean; person: (side: Side, who: Who) => string }) {
  const t = useTranslations("live");
  if (!serving) return null;
  const serves = serving.side === side;
  if (!serves && !doubles) return <span className="min-h-7" />;
  const name = person(side, serves ? serving.server : serving.receiver);
  return (
    <span className={`flex min-h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-sm font-bold ${serves ? "bg-white text-slate-900" : "bg-black/20"}`}>
      {serves && <span aria-hidden className="size-3 shrink-0 rounded-full bg-orange-500" />}
      <span className="truncate">{serves ? (doubles ? t("servesName", { name }) : t("serves")) : t("receivesName", { name })}</span>
    </span>
  );
}

/** One time-out of a minute per side: the button starts the clock, everybody sees it run. */
function TimeOut({ startedAt, name, canEnter, start, undo }: {
  startedAt: string | null; name: string; canEnter: boolean; start: () => void; undo: () => void;
}) {
  const t = useTranslations("live");
  // null until the first tick: the server does not know the clock of this phone.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!startedAt) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(() => {
      tick();
      if (timeoutLeft(startedAt, Date.now()) === 0) clearInterval(timer);
    }, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [startedAt]);

  if (!startedAt) {
    return canEnter ? (
      <button type="button" onClick={start} aria-label={t("timeoutFor", { name })} className="min-h-11 rounded-2xl bg-slate-800 text-sm font-bold">{t("timeout")}</button>
    ) : <span />;
  }
  const left = now === null ? 0 : timeoutLeft(startedAt, now);
  return (
    <div className={`flex min-h-11 flex-col items-center justify-center rounded-2xl px-2 py-1 text-center text-sm ${left > 0 ? "bg-amber-400 font-extrabold text-slate-900" : "bg-slate-800 text-slate-400"}`}>
      <span role="timer">{left > 0 ? t("timeoutLeft", { n: left }) : t("timeoutUsed")}</span>
      {canEnter && <button type="button" onClick={undo} aria-label={t("timeoutUndoFor", { name })} className="text-xs font-normal underline">{t("timeoutUndo")}</button>}
    </div>
  );
}
