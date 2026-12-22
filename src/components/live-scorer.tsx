"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import { deleteLiveGame } from "@/app/(app)/live/actions";
import { scoreFromPoints, validSet } from "@/lib/live";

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
};

type Action = { kind: "w" | "l" | "undo" } | { kind: "set"; us: number; them: number };

// The scoring screen at the table: tap the player who won the point. Each tap is shown at
// once and saved in order; followers see it through Realtime. Without rights to enter it
// is a big live scoreboard.
export function LiveScorer({ url, anonKey, initial }: { url: string; anonKey: string; initial: GameInfo }) {
  const t = useTranslations("live");
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const [points, setPoints] = useState(initial.points);
  const [by, setBy] = useState(initial.updated_by);
  const [error, setError] = useState(false);
  const [typing, setTyping] = useState(false);
  const [us, setUs] = useState("");
  const [them, setThem] = useState("");
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const s = scoreFromPoints(points, initial.best_of);
  const canTap = initial.can_enter && !s.finished;
  const opponent = initial.opponent_name || t("opponentShort");

  // Points tapped elsewhere (a second phone, or tags of the match) come in live.
  useEffect(() => {
    const channel = supabase
      .channel(`live-game-${initial.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "live_game", filter: `id=eq.${initial.id}` },
        (msg) => {
          if (pending.current > 0) return; // our own taps are still on their way
          const row = msg.new as { points?: string };
          if (typeof row.points === "string") setPoints(row.points);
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

      <div className="grid flex-1 grid-cols-2 gap-3">
        {[
          { side: "w" as const, name: initial.player_name, score: s.curUs, cls: "bg-brand" },
          { side: "l" as const, name: opponent, score: s.curThem, cls: "bg-slate-700" },
        ].map((b) =>
          canTap ? (
            <button
              key={b.side}
              type="button"
              onClick={() => send({ kind: b.side })}
              className={`${b.cls} flex min-h-56 flex-col items-center justify-center gap-1 rounded-[1.75rem] active:scale-[0.98]`}
              aria-label={t("pointFor", { name: b.name })}
            >
              <span className="px-2 text-center text-base font-bold">{b.name}</span>
              <span className="text-8xl leading-none font-black tabular-nums">{b.score}</span>
              <span className="text-sm opacity-80">{t("tap")}</span>
            </button>
          ) : (
            <div key={b.side} className={`${b.cls} flex min-h-56 flex-col items-center justify-center gap-1 rounded-[1.75rem]`}>
              <span className="px-2 text-center text-base font-bold">{b.name}</span>
              <span className="text-8xl leading-none font-black tabular-nums">{s.finished ? (b.side === "w" ? s.setsUs : s.setsThem) : b.score}</span>
            </div>
          ),
        )}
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
