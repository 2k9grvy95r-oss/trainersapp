"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Animation } from "@/lib/exercise-animation";
import type { View } from "@/lib/exercise-3d/scene";
import { buildTimeline } from "@/lib/exercise-3d/timeline";

const VIEWS = ["auto", "behind", "side", "top"] as const;
type Scene = ReturnType<typeof import("@/lib/exercise-3d/scene").createScene>;

/** The rally played by two 3D players. The 3D code and the players are only fetched when this is shown. */
export function ExerciseAnimation3D({ anim, playing, speed, label, onStep, onFail }: {
  anim: Animation;
  playing: boolean;
  speed: number;
  label: string;
  onStep: (n: number) => void;
  onFail: () => void;
}) {
  const t = useTranslations("animation");
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const line = useMemo(() => buildTimeline(anim), [anim]);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View | null>("auto");
  const live = useRef({ playing, speed, onStep, onFail, view });
  useEffect(() => {
    live.current = { playing, speed, onStep, onFail, view };
  });

  useEffect(() => {
    const el = canvas.current!;
    let stopped = false, id = 0, clock = 0, last = 0, step = 0, stale = true;
    let resize: ResizeObserver | null = null;
    (async () => {
      const { createScene, loadHuman } = await import("@/lib/exercise-3d/scene");
      await loadHuman();
      if (stopped) return;
      const s = createScene(el, line);
      scene.current = s;
      s.onFree = () => setView(null);
      s.onChange = () => { stale = true; };
      if (live.current.view) s.setView(live.current.view);
      const size = () => { if (el.clientWidth) { s.resize(el.clientWidth, el.clientHeight, Math.min(devicePixelRatio, 2)); stale = true; } };
      resize = new ResizeObserver(size);
      resize.observe(el);
      size();
      const frame = (now: number) => {
        const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
        last = now;
        if (live.current.playing) clock = (clock + dt * live.current.speed) % line.loop;
        if (live.current.playing || stale) {
          stale = false; // a paused picture is only drawn again when the camera moves
          s.render(clock);
          const n = s.step(clock);
          if (n !== step) live.current.onStep((step = n));
        }
        id = requestAnimationFrame(frame);
      };
      id = requestAnimationFrame(frame);
      setReady(true);
    })().catch((e) => {
      console.warn("3D animation not available", e);
      if (!stopped) live.current.onFail();
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(id);
      resize?.disconnect();
      scene.current?.dispose();
      scene.current = null;
    };
  }, [line]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-[46vh] min-h-64 overflow-hidden rounded-2xl bg-[#070d14]">
        <canvas ref={canvas} role="img" aria-label={label} className="block h-full w-full touch-none" />
        {!ready && <p role="status" className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">{t("loading3d")}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => { setView(v); scene.current?.setView(v); scene.current?.onChange?.(); }}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${view === v ? "bg-teal-100 text-brand ring-2 ring-brand" : "bg-white/90 text-slate-800"}`}
          >
            {t(`view_${v}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
