"use client";

import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslations } from "next-intl";
import {
  COLORS,
  MAX_PANELS,
  NET_Y,
  PANEL_H,
  PANEL_W,
  SYMBOLS,
  TABLE,
  emptyBoard,
  type BoardData,
  type BoardItem,
  type Symbol,
} from "@/lib/board";

type Pt = [number, number];
type Tool = "arrow" | "move" | "free" | "sym" | "text" | "drag" | "erase";
type Color = (typeof COLORS)[number];

// ---------------------------------------------------------------------------
// Drawing (shared by the editor and the read-only view)
// ---------------------------------------------------------------------------

function Markers({ id }: { id: string }) {
  return (
    <defs>
      {COLORS.map((c, i) => (
        <marker key={c} id={`${id}-h${i}`} viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10z" fill={c} />
        </marker>
      ))}
    </defs>
  );
}

function Panels({ n }: { n: number }) {
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const ox = i * PANEL_W;
        return (
          <g key={i}>
            <rect x={ox + TABLE.x} y={TABLE.y} width={TABLE.w} height={TABLE.h} fill="#fff" stroke="#111827" strokeWidth="1.6" />
            <line x1={ox + TABLE.x - 20} x2={ox + TABLE.x + TABLE.w + 20} y1={NET_Y} y2={NET_Y} stroke="#111827" strokeWidth="2.4" />
            <text x={ox + 16} y={NET_Y - 30} fontSize="16" fontWeight="700" fill="#111827" fontFamily="system-ui, sans-serif">B</text>
            <text x={ox + 16} y={NET_Y + 42} fontSize="16" fontWeight="700" fill="#111827" fontFamily="system-ui, sans-serif">A</text>
          </g>
        );
      })}
    </g>
  );
}

function SymbolShape({ k, x, y, c }: { k: Symbol; x: number; y: number; c: string }) {
  const sw = 1.8;
  switch (k) {
    case "ball":
      return <circle cx={x} cy={y} r="5" fill={c} stroke="#fff" strokeWidth="1" />;
    case "playerA":
    case "playerB":
      return (
        <g>
          <circle cx={x} cy={y} r="11" fill="#fff" stroke={c} strokeWidth={sw} />
          <text x={x} y={y + 4.5} textAnchor="middle" fontSize="13" fontWeight="800" fill={c} fontFamily="system-ui, sans-serif">
            {k === "playerA" ? "A" : "B"}
          </text>
        </g>
      );
    case "topspin":
    case "backspin":
    case "sidespin": {
      // A ball with a curved arrow: over the top (topspin), under it (backspin) or around the side.
      const arc =
        k === "topspin"
          ? `M${x - 11} ${y + 2} A11 11 0 0 1 ${x + 10} ${y - 5}`
          : k === "backspin"
            ? `M${x + 11} ${y - 2} A11 11 0 0 1 ${x - 10} ${y + 5}`
            : `M${x - 5} ${y - 10} A11 11 0 0 1 ${x + 5} ${y + 10}`;
      const head =
        k === "topspin"
          ? `M${x + 10} ${y - 5} l-6 -1 M${x + 10} ${y - 5} l-1 6`
          : k === "backspin"
            ? `M${x - 10} ${y + 5} l6 1 M${x - 10} ${y + 5} l1 -6`
            : `M${x + 5} ${y + 10} l1 -6 M${x + 5} ${y + 10} l-6 -1`;
      return (
        <g fill="none" stroke={c} strokeWidth={sw} strokeLinecap="round">
          <circle cx={x} cy={y} r="4.5" fill={c} stroke="none" />
          <path d={arc} />
          <path d={head} />
        </g>
      );
    }
    case "target":
      return <circle cx={x} cy={y} r="16" fill={`${c}22`} stroke={c} strokeWidth={sw} strokeDasharray="4 3" />;
    case "cross":
      return <path d={`M${x - 7} ${y - 7}l14 14M${x + 7} ${y - 7}l-14 14`} stroke={c} strokeWidth="3" strokeLinecap="round" />;
  }
}

function freePath(p: Pt[]) {
  return p.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
}

function ItemShape({ item, mid }: { item: BoardItem; mid: string }) {
  const marker = (c: string) => `url(#${mid}-h${Math.max(0, COLORS.indexOf(c as Color))})`;
  switch (item.t) {
    case "arrow": {
      const [ax, ay] = item.a;
      const [bx, by] = item.b;
      const len = Math.hypot(bx - ax, by - ay) || 1;
      // Number beside the arrow, a bit after its start (like on the exercise cards).
      const nx = ax + (bx - ax) * 0.3 + ((by - ay) / len) * 10;
      const ny = ay + (by - ay) * 0.3 - ((bx - ax) / len) * 10;
      return (
        <g>
          <line x1={ax} y1={ay} x2={bx} y2={by} stroke={item.c} strokeWidth="2" markerEnd={marker(item.c)} />
          {item.n > 0 && (
            <text x={nx} y={ny + 4} textAnchor="middle" fontSize="12" fontWeight="700" fill={item.c} fontFamily="system-ui, sans-serif">
              {item.n}
            </text>
          )}
        </g>
      );
    }
    case "move":
      return <line x1={item.a[0]} y1={item.a[1]} x2={item.b[0]} y2={item.b[1]} stroke={item.c} strokeWidth="2" strokeDasharray="6 4" markerEnd={marker(item.c)} />;
    case "free":
      return <path d={freePath(item.p as Pt[])} fill="none" stroke={item.c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" markerEnd={marker(item.c)} />;
    case "sym":
      return <SymbolShape k={item.k} x={item.x} y={item.y} c={item.c} />;
    case "text":
      return (
        <text x={item.x} y={item.y} textAnchor="middle" fontSize="11" fontWeight="700" fill={item.c} fontFamily="system-ui, sans-serif" paintOrder="stroke" stroke="#fff" strokeWidth="3">
          {item.s}
        </text>
      );
  }
}

// Read-only drawing, e.g. as a preview in a list or for the player.
export function BoardView({ data, className = "", label }: { data: BoardData; className?: string; label?: string }) {
  const mid = `bv${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg viewBox={`0 0 ${data.panels * PANEL_W} ${PANEL_H}`} className={`bg-white ${className}`} role="img" aria-label={label}>
      <Markers id={mid} />
      <Panels n={data.panels} />
      {data.items.map((it, i) => (
        <ItemShape key={i} item={it} mid={mid} />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

function moved(item: BoardItem, dx: number, dy: number): BoardItem {
  const mv = ([x, y]: readonly [number, number]): Pt => [x + dx, y + dy];
  switch (item.t) {
    case "arrow":
    case "move":
      return { ...item, a: mv(item.a), b: mv(item.b) };
    case "free":
      return { ...item, p: item.p.map(mv) };
    default:
      return { ...item, x: item.x + dx, y: item.y + dy };
  }
}

const QUICK = ["fhTopspin", "bhTopspin", "fhPush", "bhPush", "shortServe", "longServe", "flip", "block", "smash", "elbow"] as const;

const round = (v: number) => Math.round(v * 10) / 10;

function ToolButton({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={label}
      className={`flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-1.5 py-1 text-[11px] leading-tight ${on ? "bg-teal-100 font-bold text-brand ring-2 ring-brand" : "bg-slate-100 text-slate-700"}`}
    >
      <svg viewBox="-16 -16 32 32" className="h-6 w-6" aria-hidden>
        {children}
      </svg>
      <span className="max-w-16 truncate">{label}</span>
    </button>
  );
}

export function TacticBoard({
  initial,
  name,
  defaultPanels = 1,
}: {
  initial?: BoardData | null;
  name?: string; // when set, the drawing is posted with the surrounding form under this name
  defaultPanels?: number;
}) {
  const t = useTranslations("board");
  const quickTexts = QUICK.map((k) => t(`quick.${k}`));
  const [board, setBoard] = useState<BoardData>(initial ?? emptyBoard(defaultPanels));
  const [history, setHistory] = useState<BoardData[]>([]);
  const [tool, setTool] = useState<Tool>("arrow");
  const [symbol, setSymbol] = useState<Symbol>("ball");
  const [color, setColor] = useState<Color>(COLORS[0]);
  const [text, setText] = useState(quickTexts[0]);
  const [draft, setDraft] = useState<BoardItem | null>(null);
  const [full, setFull] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ i: number; start: Pt; orig: BoardItem } | null>(null);
  const start = useRef<Pt | null>(null);
  const mid = `tb${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  const width = board.panels * PANEL_W;

  const commit = useCallback((next: BoardData) => {
    setHistory((h) => [...h.slice(-49), board]);
    setBoard(next);
  }, [board]);

  const toPoint = (e: ReactPointerEvent): Pt => {
    const el = svg.current!;
    const ctm = el.getScreenCTM();
    if (!ctm) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [round(Math.min(width, Math.max(0, p.x))), round(Math.min(PANEL_H, Math.max(0, p.y)))];
  };

  const nextNumber = () => board.items.reduce((m, it) => (it.t === "arrow" ? Math.max(m, it.n) : m), 0) + 1;

  function onDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button > 0) return;
    const p = toPoint(e);
    const hit = (e.target as Element).closest("[data-i]");
    const hitIndex = hit ? Number(hit.getAttribute("data-i")) : -1;
    if (tool === "erase") {
      if (hitIndex >= 0) commit({ ...board, items: board.items.filter((_, i) => i !== hitIndex) });
      return;
    }
    if (tool === "drag") {
      if (hitIndex >= 0) {
        drag.current = { i: hitIndex, start: p, orig: board.items[hitIndex] };
        setHistory((h) => [...h.slice(-49), board]);
        svg.current?.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (tool === "sym") {
      commit({ ...board, items: [...board.items, { t: "sym", k: symbol, x: p[0], y: p[1], c: color }] });
      return;
    }
    if (tool === "text") {
      const s = text.trim().slice(0, 40);
      if (s) commit({ ...board, items: [...board.items, { t: "text", x: p[0], y: p[1], s, c: color }] });
      return;
    }
    start.current = p;
    svg.current?.setPointerCapture(e.pointerId);
    if (tool === "free") setDraft({ t: "free", p: [p, p], c: color });
    else if (tool === "move") setDraft({ t: "move", a: p, b: p, c: color });
    else setDraft({ t: "arrow", a: p, b: p, c: color, n: nextNumber() });
  }

  function onMove(e: ReactPointerEvent<SVGSVGElement>) {
    const p = toPoint(e);
    if (drag.current) {
      const { i, start: s, orig } = drag.current;
      const it = moved(orig, p[0] - s[0], p[1] - s[1]);
      setBoard((b) => ({ ...b, items: b.items.map((x, j) => (j === i ? it : x)) }));
      return;
    }
    if (!draft || !start.current) return;
    if (draft.t === "free") {
      const last = draft.p[draft.p.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3 && draft.p.length < 400) setDraft({ ...draft, p: [...draft.p, p] });
    } else if (draft.t === "arrow" || draft.t === "move") {
      setDraft({ ...draft, b: p });
    }
  }

  function onUp() {
    if (drag.current) {
      drag.current = null;
      return;
    }
    const d = draft;
    setDraft(null);
    start.current = null;
    if (!d) return;
    const long =
      d.t === "free"
        ? d.p.length > 3
        : d.t === "arrow" || d.t === "move"
          ? Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) > 10
          : false;
    if (long) commit({ ...board, items: [...board.items, d.t === "free" ? { ...d, p: d.p.slice(1) } : d] });
  }

  function undo() {
    if (!history.length) return;
    setBoard(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  }

  function clear() {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    setConfirmClear(false);
    commit({ ...board, items: [] });
  }

  function setPanels(n: number) {
    const panels = Math.min(MAX_PANELS, Math.max(1, n));
    if (panels !== board.panels) commit({ ...board, panels });
  }

  // Big screen: the board fills the phone, preferably turned sideways.
  async function toggleFull() {
    const next = !full;
    setFull(next);
    try {
      if (next) {
        await wrap.current?.requestFullscreen?.();
        await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape");
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // iPhone and some browsers: no real fullscreen, the board still covers the screen
    }
  }

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const tools: { id: Tool; label: string; icon: React.ReactNode }[] = [
    { id: "arrow", label: t("tool.arrow"), icon: <><path d="M-10 10 9 -9" stroke="currentColor" strokeWidth="2.5" /><path d="M10 -10 1 -8 8 -1z" fill="currentColor" /></> },
    { id: "free", label: t("tool.free"), icon: <><path d="M-11 9C-9 -6 3 8 8 -7" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M9 -11 3 -5 11 -3z" fill="currentColor" /></> },
    { id: "move", label: t("tool.move"), icon: <><path d="M-10 0H8" stroke="currentColor" strokeWidth="2.5" strokeDasharray="4 3" /><path d="M11 0 4 -5V5z" fill="currentColor" /></> },
    { id: "sym", label: t("tool.sym"), icon: <><circle r="8" fill="none" stroke="currentColor" strokeWidth="2.5" /><text y="4.5" textAnchor="middle" fontSize="12" fontWeight="800" fill="currentColor">A</text></> },
    { id: "text", label: t("tool.text"), icon: <text y="7" textAnchor="middle" fontSize="20" fontWeight="800" fill="currentColor">T</text> },
    { id: "drag", label: t("tool.drag"), icon: <path d="M0 -12V12M-12 0H12M0 -12l-4 4M0 -12l4 4M0 12l-4 -4M0 12l4 -4M-12 0l4 -4M-12 0l4 4M12 0l-4 -4M12 0l-4 4" stroke="currentColor" strokeWidth="2" fill="none" /> },
    { id: "erase", label: t("tool.erase"), icon: <path d="M-10 4 2 -8l8 8-8 8h-8zM-2 12H11" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinejoin="round" /> },
  ];

  const bar = `flex gap-1.5 ${full ? "flex-col" : "overflow-x-auto pb-1"}`;

  const controls = (
    <div className={`flex gap-2 ${full ? "w-[9.5rem] shrink-0 flex-col overflow-y-auto p-2" : "flex-col"}`}>
      {full && (
        <button type="button" onClick={toggleFull} className="btn-primary">
          ✓ {t("done")}
        </button>
      )}
      <div className={full ? "grid grid-cols-2 gap-1.5" : bar}>
        {tools.map((x) => (
          <ToolButton key={x.id} on={tool === x.id} onClick={() => setTool(x.id)} label={x.label}>
            {x.icon}
          </ToolButton>
        ))}
      </div>
      {tool === "sym" && (
        <div className={full ? "grid grid-cols-2 gap-1.5" : bar}>
          {SYMBOLS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setSymbol(k)}
              aria-pressed={symbol === k}
              className={`flex min-w-14 flex-col items-center rounded-xl px-1 py-1 text-[11px] ${symbol === k ? "bg-teal-100 font-bold text-brand ring-2 ring-brand" : "bg-slate-100 text-slate-700"}`}
            >
              <svg viewBox="-18 -18 36 36" className="h-7 w-7" aria-hidden>
                <SymbolShape k={k} x={0} y={0} c={color} />
              </svg>
              <span className="max-w-16 truncate">{t(`sym.${k}`)}</span>
            </button>
          ))}
        </div>
      )}
      {tool === "text" && (
        <div className="flex flex-col gap-1.5">
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} placeholder={t("textPlaceholder")} aria-label={t("textPlaceholder")} className="input py-1 text-sm" />
          <div className={`flex gap-1 ${full ? "flex-col" : "flex-wrap"}`}>
            {quickTexts.map((q) => (
              <button key={q} type="button" onClick={() => setText(q)} className={`chip text-xs ${text === q ? "chip-on" : ""}`}>
                {q}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">{t("textHelp")}</p>
        </div>
      )}
      <div className={"flex flex-wrap items-center gap-2"}>
        <div className="flex gap-1.5" role="group" aria-label={t("color")}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-pressed={color === c}
              aria-label={t(`colorName.${COLORS.indexOf(c)}`)}
              className={`${full ? "h-7 w-7" : "h-8 w-8"} rounded-full ${color === c ? "ring-2 ring-brand ring-offset-2" : ""}`}
              style={{ background: c }}
            />
          ))}
        </div>
        <button type="button" onClick={undo} disabled={!history.length} className="btn-secondary px-2.5 py-1 text-sm disabled:opacity-40">
          ↶ {t("undo")}
        </button>
        <button type="button" onClick={clear} disabled={!board.items.length} className={`btn-secondary px-2.5 py-1 text-sm disabled:opacity-40 ${confirmClear ? "text-red-700 ring-2 ring-red-300" : ""}`}>
          {confirmClear ? t("clearSure") : t("clear")}
        </button>
        <span className="flex items-center gap-1 text-sm">
          <button type="button" onClick={() => setPanels(board.panels - 1)} disabled={board.panels <= 1} className="btn-secondary h-8 w-8 p-0 disabled:opacity-40" aria-label={t("lessTables")}>−</button>
          <span className="whitespace-nowrap">{t("tables", { n: board.panels })}</span>
          <button type="button" onClick={() => setPanels(board.panels + 1)} disabled={board.panels >= MAX_PANELS} className="btn-secondary h-8 w-8 p-0 disabled:opacity-40" aria-label={t("moreTables")}>+</button>
        </span>
        {!full && (
          <button type="button" onClick={toggleFull} className="btn-primary px-3 py-1 text-sm">
            ⛶ {t("fullscreen")}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div ref={wrap} className={full ? "fixed inset-0 z-50 flex bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" : "flex flex-col gap-2"}>
      {full && controls}
      <div className={full ? "relative flex min-w-0 flex-1 items-center justify-center bg-slate-50 p-1" : "rounded-xl ring-1 ring-slate-200"}>
        <svg
          ref={svg}
          viewBox={`0 0 ${width} ${PANEL_H}`}
          className={`touch-none select-none bg-white ${full ? "h-full max-h-full w-full" : "w-full rounded-xl"} ${tool === "drag" ? "cursor-move" : tool === "erase" ? "cursor-pointer" : "cursor-crosshair"}`}
          style={full ? undefined : { maxHeight: "60vh" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          role="img"
          aria-label={t("boardLabel")}
        >
          <Markers id={mid} />
          <Panels n={board.panels} />
          {board.items.map((it, i) => (
            <g key={i} data-i={i} className={tool === "erase" || tool === "drag" ? "cursor-pointer" : ""}>
              {/* wider invisible hit area so a finger can grab thin lines */}
              {(it.t === "arrow" || it.t === "move") && <line x1={it.a[0]} y1={it.a[1]} x2={it.b[0]} y2={it.b[1]} stroke="transparent" strokeWidth="16" />}
              {it.t === "free" && <path d={freePath(it.p as Pt[])} stroke="transparent" strokeWidth="16" fill="none" />}
              {(it.t === "sym" || it.t === "text") && <circle cx={it.x} cy={it.y - (it.t === "text" ? 4 : 0)} r="16" fill="transparent" />}
              <ItemShape item={it} mid={mid} />
            </g>
          ))}
          {draft && <ItemShape item={draft} mid={mid} />}
        </svg>
        {full && <p className="pointer-events-none absolute inset-x-0 bottom-1 hidden text-center text-xs text-slate-500 portrait:block">{t("rotateHint")}</p>}
      </div>
      {!full && controls}
      {name && <input type="hidden" name={name} value={JSON.stringify(board)} />}
    </div>
  );
}
