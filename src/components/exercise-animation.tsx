"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ExerciseAnimation3D } from "@/components/exercise-animation-3d";
import {
  FEET,
  NET_Y,
  TABLE,
  ballAt,
  buildAnimation,
  elbow,
  own,
  playerState,
  turnPt,
  type AnimPath,
  type Animation,
  type Player,
  type PlayerState,
} from "@/lib/exercise-animation";

const BRAND = "#0f766e";
const SPEEDS = [
  ["slow", 0.5],
  ["normal", 1],
  ["fast", 1.8],
] as const;

function PlayerShape({ p, st }: { p: Player; st: PlayerState }) {
  const [x, y] = st.pos;
  const sh = own(p, turnPt([12, 0], st.turn));
  const S: [number, number] = [x + sh[0], y + sh[1]];
  const [E, H] = elbow(S, st.bat, 11, 12, st.pos);
  const hitting = Math.abs(st.ph) < 0.3;
  return (
    <g>
      {(["L", "R"] as const).map((f, i) => {
        const lf = own(p, FEET[f]);
        return <ellipse key={f} cx={st.feet[i][0] + lf[0]} cy={st.feet[i][1] + lf[1]} rx="3.2" ry="4.6" fill="#475569" />;
      })}
      <polyline points={`${S} ${E} ${H}`} fill="none" stroke="#334155" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse rx="15" ry="6.5" fill={p === "A" ? "#1e293b" : BRAND} transform={`translate(${x} ${y}) rotate(${(p === "B" ? 180 : 0) + st.turn})`} />
      <circle cx={x} cy={y + (p === "A" ? 1 : -1)} r="6.5" fill="#fde7d4" stroke="#334155" strokeWidth="1" />
      <text x={x} y={y + (p === "A" ? 4 : 2.5)} textAnchor="middle" fontSize="8" fontWeight="800" fill="#111827" fontFamily="system-ui, sans-serif">
        {p}
      </text>
      {/* red rubber = forehand side, black rubber = backhand side */}
      <circle cx={st.bat[0]} cy={st.bat[1]} r="4.6" fill={st.kind === "BH" ? "#111827" : "#dc2626"} stroke="#111827" strokeWidth="0.8" />
      {hitting && (
        <text x={x} y={y + (p === "A" ? 24 : -17)} textAnchor="middle" fontSize="8" fontWeight="800" fill={BRAND} fontFamily="system-ui, sans-serif">
          {st.kind === "BH" ? "RH" : "VH"}
        </text>
      )}
    </g>
  );
}

function Table({ anim, t, label }: { anim: Animation; t: number; label: string }) {
  let cur = anim.shots[0];
  for (const s of anim.shots) if (s.t <= t) cur = s;
  const u = Math.max(0, Math.min(1, (t - cur.t) / 1.35));
  const [bx, by, bh] = t < 0 ? [cur.contact[0], cur.contact[1], 0.35] : ballAt(cur, u);
  const toLand = Math.hypot(bx - cur.land[0], by - cur.land[1]);
  const small = { fontSize: 7, fontWeight: 600, fill: "#94a3b8", fontFamily: "system-ui, sans-serif" };
  return (
    <svg viewBox="0 0 200 300" className="mx-auto block max-h-[46vh] w-full bg-white" role="img" aria-label={label}>
      <defs>
        {[["off", "#94a3b8"], ["on", BRAND]].map(([id, c]) => (
          <marker key={id} id={`anim-${id}`} viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto">
            <path d="M0 0 10 5 0 10z" fill={c} />
          </marker>
        ))}
      </defs>
      <rect x={TABLE.x} y={TABLE.y} width={TABLE.w} height={TABLE.h} fill="#fff" stroke="#111827" strokeWidth="1.6" />
      <line x1="100" x2="100" y1={TABLE.y} y2={TABLE.y + TABLE.h} stroke="#cbd5e1" strokeWidth="0.8" />
      <line x1={TABLE.x - 20} x2={TABLE.x + TABLE.w + 20} y1={NET_Y} y2={NET_Y} stroke="#111827" strokeWidth="2.4" />
      <text x="12" y={NET_Y - 30} fontSize="16" fontWeight="700" fill="#111827" fontFamily="system-ui, sans-serif">B</text>
      <text x="12" y={NET_Y + 42} fontSize="16" fontWeight="700" fill="#111827" fontFamily="system-ui, sans-serif">A</text>
      <text x={TABLE.x + 4} y={TABLE.y + 10} {...small}>VH</text>
      <text x={TABLE.x + TABLE.w - 14} y={TABLE.y + 10} {...small}>RH</text>
      <text x={TABLE.x + 4} y={TABLE.y + TABLE.h - 4} {...small}>RH</text>
      <text x={TABLE.x + TABLE.w - 14} y={TABLE.y + TABLE.h - 4} {...small}>VH</text>
      {anim.arrows.map((a) => {
        const on = a.n === cur.n;
        const [ax, ay] = a.from;
        const [bx2, by2] = a.to;
        const len = Math.hypot(bx2 - ax, by2 - ay) || 1;
        return (
          <g key={a.n}>
            <line x1={ax} y1={ay} x2={bx2} y2={by2} stroke={on ? BRAND : "#cbd5e1"} strokeWidth={on ? 2.2 : 1.4} markerEnd={`url(#anim-${on ? "on" : "off"})`} />
            <text
              x={ax + (bx2 - ax) * 0.25 + ((by2 - ay) / len) * 8}
              y={ay + (by2 - ay) * 0.25 - ((bx2 - ax) / len) * 8 + 4}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill={on ? BRAND : "#94a3b8"}
              fontFamily="system-ui, sans-serif"
            >
              {a.n}
            </text>
          </g>
        );
      })}
      <PlayerShape p="A" st={playerState(anim, "A", t)} />
      <PlayerShape p="B" st={playerState(anim, "B", t)} />
      {toLand < 10 && <circle cx={cur.land[0]} cy={cur.land[1]} r={9 - toLand * 0.5} fill="none" stroke="#f97316" strokeWidth="1.2" opacity="0.9" />}
      <ellipse cx={bx} cy={by} rx="3" ry="1.6" fill="#0003" />
      <circle cx={bx} cy={by - bh * 10} r={3.2 + bh * 1.4} fill="#f97316" stroke="#fff" strokeWidth="0.8" />
    </svg>
  );
}

/** The card's ball paths as an animation, with play/pause, speed and the steps lighting up. */
export function ExerciseAnimation({
  paths,
  repeatFromStep,
  sections,
  stepText,
  label,
}: {
  paths: AnimPath[];
  repeatFromStep: number | null;
  sections: (string | null)[];
  stepText: Record<string, string>; // "section|step" -> text shown under the table
  label: string;
}) {
  const t = useTranslations("animation");
  const [section, setSection] = useState(sections[0] ?? null);
  const anim = useMemo(() => buildAnimation(paths, repeatFromStep, section), [paths, repeatFromStep, section]);
  // Calm start for people who prefer less motion: begin paused. (Only rendered after a tap, so no server render.)
  const [playing, setPlaying] = useState(() => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const [speed, setSpeed] = useState(1);
  const [clock, setClock] = useState(0);
  // 3D players first; the drawing from above for who prefers it, and when the device cannot show 3D.
  const [mode, setMode] = useState<"3d" | "flat">("3d");
  const [no3d, setNo3d] = useState(false);
  const [step3d, setStep3d] = useState(0);
  const ref = useRef({ playing: false, speed, loop: anim?.loop ?? 1 });
  useEffect(() => {
    ref.current = { playing: playing && mode === "flat", speed, loop: anim?.loop ?? 1 };
  }, [playing, speed, anim, mode]);

  useEffect(() => {
    let last = performance.now();
    let id = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const r = ref.current;
      if (r.playing) setClock((c) => (c + dt * r.speed) % r.loop);
      id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, []);

  if (!anim) return null;
  const time = clock - 0.4; // short pause before the serve
  let current = anim.shots[0].n;
  for (const s of anim.shots) if (s.t <= time) current = s.n;
  if (mode === "3d" && step3d) current = step3d;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setPlaying((p) => !p)} className="min-w-28 rounded-full bg-brand px-4 py-2 font-bold text-white">
          {playing ? `⏸ ${t("pause")}` : `▶ ${t("play")}`}
        </button>
        {SPEEDS.map(([key, v]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSpeed(v)}
            aria-pressed={speed === v}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${speed === v ? "bg-teal-100 text-brand ring-2 ring-brand" : "bg-white/90 text-slate-800"}`}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {sections.length > 1 && (
        <div className="flex gap-2">
          {sections.map((s) => (
            <button
              key={s ?? "-"}
              type="button"
              onClick={() => { setSection(s); setClock(0); setStep3d(0); }}
              aria-pressed={s === section}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${s === section ? "bg-teal-100 text-brand ring-2 ring-brand" : "bg-white/90 text-slate-800"}`}
            >
              {t("section", { section: s ?? "" })}
            </button>
          ))}
        </div>
      )}
      {!no3d && (
        <div className="grid grid-cols-2 gap-2">
          {(["3d", "flat"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMode(m); setStep3d(0); }}
              aria-pressed={mode === m}
              className={`rounded-full px-3 py-2 text-sm font-semibold ${mode === m ? "bg-teal-100 text-brand ring-2 ring-brand" : "bg-white/90 text-slate-800"}`}
            >
              {t(`mode_${m}`)}
            </button>
          ))}
        </div>
      )}
      {mode === "3d" ? (
        <ExerciseAnimation3D
          key={section ?? "-"}
          anim={anim}
          playing={playing}
          speed={speed}
          label={label}
          onStep={setStep3d}
          onFail={() => { setNo3d(true); setMode("flat"); }}
        />
      ) : (
        <div className="rounded-2xl bg-white p-2">
          <Table anim={anim} t={time} label={label} />
        </div>
      )}
      <p className="text-xs text-slate-300">{t("legend")}</p>
      <ol className="flex flex-col gap-1">
        {anim.steps.map((n) => (
          <li
            key={n}
            className={`rounded-lg px-3 py-1.5 text-sm ${n === current ? "bg-teal-100 font-bold text-slate-900 ring-2 ring-brand" : "bg-white/90 text-slate-700"}`}
          >
            {stepText[`${section ?? ""}|${n}`] ?? `${n}.`}
          </li>
        ))}
      </ol>
    </div>
  );
}
