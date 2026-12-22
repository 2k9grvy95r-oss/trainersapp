"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { tournamentAction } from "../actions";

type Target = { value: string; el: HTMLElement; text: string };

const DRAG_START = 5; // pixels before a press becomes a drag
const EDGE = 90; // the page scrolls when dragging this close to the top or bottom

// Change the draw by dragging with the mouse (or a pen): dropped on a player the two swap, dropped elsewhere
// on a group the player moves there. The groups inside are marked with data-group (id), data-group-n (number)
// and data-player, data-player-name; only rows with data-drag can be picked up. Touch keeps scrolling the
// page; there, and with the keyboard, the list below each player does the same.
export function GroupDrag({ tournamentId, seriesId, back, children }: { tournamentId: string; seriesId: string; back: string; children: ReactNode }) {
  const t = useTranslations("tournaments");
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ name: string; hint: string | null; x: number; y: number } | null>(null);
  const [busy, startTransition] = useTransition();

  const press = (e: React.PointerEvent) => {
    const pressed = e.target as Element;
    const row = pressed.closest<HTMLElement>("[data-drag]");
    if (!row || e.pointerType === "touch" || e.button !== 0 || busy || pressed.closest("form")) return;
    const player = row.dataset.player!;
    const name = row.dataset.playerName!;
    const own = row.closest<HTMLElement>("[data-group]");
    const start = { x: e.clientX, y: e.clientY };
    let point = start;
    let active = false;
    let frame = 0;
    let over: Target | null = null;

    const targetAt = (): Target | null => {
      const el = document.elementFromPoint(point.x, point.y);
      const group = el?.closest<HTMLElement>("[data-group]");
      if (!group || group === own || !root.current?.contains(group)) return null;
      const other = el!.closest<HTMLElement>("[data-player]");
      return other
        ? { value: `p:${other.dataset.player}`, el: other, text: t("swapWith", { name: other.dataset.playerName! }) }
        : { value: `g:${group.dataset.group}`, el: group, text: t("moveToGroup", { n: Number(group.dataset.groupN) }) };
    };
    const mark = (next: Target | null) => {
      if (over?.el !== next?.el) {
        over?.el.removeAttribute("data-over");
        next?.el.setAttribute("data-over", "");
      }
      over = next;
    };
    const follow = () => {
      if (point.y < EDGE) window.scrollBy(0, -12);
      else if (point.y > window.innerHeight - EDGE) window.scrollBy(0, 12);
      mark(targetAt());
      setDrag({ name, hint: over?.text ?? null, ...point });
      frame = requestAnimationFrame(follow);
    };
    const move = (ev: PointerEvent) => {
      point = { x: ev.clientX, y: ev.clientY };
      if (active || Math.hypot(point.x - start.x, point.y - start.y) < DRAG_START) return;
      active = true;
      document.body.style.userSelect = "none";
      frame = requestAnimationFrame(follow);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key);
      cancelAnimationFrame(frame);
      document.body.style.userSelect = "";
      mark(null);
      setDrag(null);
    };
    const up = () => {
      const target = active ? targetAt() : null;
      stop();
      if (!target) return;
      const fd = new FormData();
      for (const [k, v] of Object.entries({ tournament_id: tournamentId, series_id: seriesId, back, op: "move", entry_id: player, target: target.value })) fd.set(k, v);
      startTransition(() => tournamentAction(fd));
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") stop(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key);
  };

  return (
    <div ref={root} onPointerDown={press} aria-busy={busy} className={busy ? "opacity-60" : undefined}>
      {children}
      {drag && (
        <div className="pointer-events-none fixed z-50 rounded-lg bg-white px-3 py-2 text-sm font-semibold shadow-xl ring-2 ring-brand" style={{ left: drag.x + 10, top: drag.y + 6 }}>
          {drag.name}
          {drag.hint && <div className="text-xs font-normal text-slate-600">{drag.hint}</div>}
        </div>
      )}
    </div>
  );
}
