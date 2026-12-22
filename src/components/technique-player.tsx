"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Scene3D } from "@/components/exercise-animation-3d";
import { momentsOf } from "@/lib/exercise-3d/strokes";
import { buildStroke } from "@/lib/exercise-3d/timeline";
import { PHASES, pictureOf, shownOf, type Phase, type Stroke } from "@/lib/technique";

const pill = (on: boolean) => `rounded-full px-3 py-2 text-sm font-semibold ${on ? "bg-teal-100 text-brand ring-2 ring-brand" : "bg-slate-100 text-slate-800"}`;

/** One stroke by a 3D player, close by and slow, and the four moments with their explanation. The texts stand still. */
export function TechniquePlayer({ stroke, name, text }: { stroke: Stroke; name: string; text: Record<Phase, string> }) {
  const t = useTranslations("technique");
  const a = useTranslations("animation");
  const all = shownOf(stroke);
  const [shown, setShown] = useState(all[0]);
  const { kind, stepIn = false } = shown;
  const moments = useMemo(() => momentsOf(kind), [kind]);
  const line = useMemo(() => buildStroke(kind, stepIn, moments), [kind, stepIn, moments]);
  const [playing, setPlaying] = useState(false); // begins when the player is loaded
  const [slow, setSlow] = useState(true);
  const [still, setStill] = useState<{ phase: Phase; t: number } | null>(null);
  const [no3d, setNo3d] = useState(false);
  const stop = (phase: Phase) => { setPlaying(false); setStill({ phase, t: line.shots[0].t + moments[phase] }); };
  return (
    <>
      <section className="card flex flex-col gap-3 p-3">
        {all.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {all.map((x) => (
              <button key={x.kind} type="button" aria-pressed={x === shown} onClick={() => { setShown(x); setPlaying(false); setStill(null); }} className={pill(x === shown)}>{t(x.name!)}</button>
            ))}
          </div>
        )}
        {no3d ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pictureOf(kind, still?.phase ?? "contact")} alt={t("figure", { stroke: name, phase: t(`phase.${still?.phase ?? "contact"}`) })} className="mx-auto w-full max-w-xl rounded-2xl" />
        ) : (
          <>
            <Scene3D
              key={kind}
              line={line}
              views={{ side: t("viewSide"), front: t("viewFront"), behind: t("viewBehind"), auto: a("view_auto") }}
              first={kind.startsWith("fh") ? "side" : "front"}
              playing={playing}
              speed={slow ? 0.35 : 1}
              seek={still}
              label={t("scene", { stroke: name })}
              size="h-[42vh] min-h-72 md:h-[52vh]"
              onReady={() => setPlaying(!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)}
              onFail={() => setNo3d(true)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => { setPlaying(!playing); setStill(null); }} className="min-w-28 rounded-full bg-brand px-4 py-2 font-bold text-white">
                {playing ? `⏸ ${a("pause")}` : `▶ ${a("play")}`}
              </button>
              <button type="button" aria-pressed={slow} onClick={() => setSlow(true)} className={pill(slow)}>{a("slow")}</button>
              <button type="button" aria-pressed={!slow} onClick={() => setSlow(false)} className={pill(!slow)}>{a("normal")}</button>
            </div>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {PHASES.map((p) => <button key={p} type="button" aria-pressed={still?.phase === p} onClick={() => stop(p)} className={pill(still?.phase === p)}>{t(`phase.${p}`)}</button>)}
        </div>
        <p className="text-xs text-slate-500">{t("legend")} {t("pick")}</p>
      </section>
      <ol className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {PHASES.map((p) => (
          <li key={p} className={`card flex flex-col gap-2 p-2 ${still?.phase === p ? "ring-2 ring-brand" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pictureOf(kind, p)} width={480} height={400} loading="lazy" alt={t("figure", { stroke: name, phase: t(`phase.${p}`) })} className="w-full rounded-xl bg-[#070d14]" />
            <h2 className="px-1 font-semibold">{t(`phase.${p}`)}</h2>
            <p className="px-1 pb-1 text-sm">{text[p]}</p>
          </li>
        ))}
      </ol>
    </>
  );
}
