"use client";

import { useEffect, useRef, useState } from "react";
import { BlockRating, type RatingData, type RatingLabels } from "@/components/block-rating";
import { ExerciseAnimation } from "@/components/exercise-animation";
import { PopupButton } from "@/components/popup-button";
import type { AnimPath } from "@/lib/exercise-animation";

type CardAnimation = {
  paths: AnimPath[];
  repeatFromStep: number | null;
  sections: (string | null)[];
  stepText: Record<string, string>;
  title: string;
  alt: string;
};
type Drawing = { id: string; label: string; url: string | null; animation: CardAnimation | null };
type Block = { id: string; name: string; minutes: number; lines: string[]; drawings?: Drawing[] };
type Labels = { start: string; pause: string; next: string; prev: string; reset: string; finished: string; blockOf: string; nextBlock: string; animation: string; close: string };
type State = { index: number; left: number };

function signal() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
  } catch {
    // no sound available
  }
  navigator.vibrate?.([300, 150, 300]);
}

// Phone timer: one block at a time, counts down, beeps and vibrates at the end of a block
// and goes on with the next block straight away.
export function LiveTimer({
  blocks,
  labels,
  rating,
  ratingLabels,
}: {
  blocks: Block[];
  labels: Labels;
  rating?: RatingData;
  ratingLabels?: RatingLabels & { rateBlock: string };
}) {
  const [state, setState] = useState<State>({ index: 0, left: (blocks[0]?.minutes ?? 0) * 60 });
  // Block whose rating sheet is open (opens by itself when a block with exercises ends).
  const [ratingFor, setRatingFor] = useState<number | null>(null);
  const [ratingBlocks, setRatingBlocks] = useState(rating?.blocks ?? {});
  const canRate = (i: number) => !!rating && !!blocks[i] && (rating.blocks[blocks[i].id]?.length ?? 0) > 0;
  const [running, setRunning] = useState(false);
  const current = useRef(state);
  const lastTick = useRef(0);

  const update = (next: State) => {
    current.current = next;
    setState(next);
  };

  useEffect(() => {
    if (!running) return;
    lastTick.current = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const passed = Math.floor((now - lastTick.current) / 1000);
      if (passed < 1) return;
      lastTick.current += passed * 1000;
      const s = current.current;
      const left = s.left - passed;
      if (left > 0) {
        update({ index: s.index, left });
        return;
      }
      signal();
      if (rating && (rating.blocks[blocks[s.index].id]?.length ?? 0) > 0) setRatingFor(s.index);
      if (s.index < blocks.length - 1) {
        update({ index: s.index + 1, left: blocks[s.index + 1].minutes * 60 });
      } else {
        update({ index: s.index, left: 0 });
        setRunning(false);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [running, blocks, rating]);

  const go = (i: number) => update({ index: i, left: blocks[i].minutes * 60 });
  const { index, left } = state;
  const block = blocks[index];
  if (!block) return null;
  const done = index === blocks.length - 1 && left === 0;
  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  const blockOf = labels.blockOf.replace("{n}", String(index + 1)).replace("{total}", String(blocks.length));

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-500">{blockOf}</p>
      <h2 className="text-2xl font-bold">{block.name}</h2>
      <div className={`text-center font-mono text-7xl font-bold tabular-nums ${left <= 60 && running ? "text-red-700" : ""}`}>
        {done ? labels.finished : `${mm}:${ss}`}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-secondary" onClick={() => go(Math.max(0, index - 1))} disabled={index === 0}>
          {labels.prev}
        </button>
        <button className="btn-primary text-lg" onClick={() => setRunning(!running)}>
          {running ? labels.pause : labels.start}
        </button>
        <button className="btn-secondary" onClick={() => go(Math.min(blocks.length - 1, index + 1))} disabled={index === blocks.length - 1}>
          {labels.next}
        </button>
      </div>
      <button className="text-sm text-slate-600 underline" onClick={() => go(index)}>
        {labels.reset}
      </button>
      {canRate(index) && ratingLabels && (
        <button type="button" className="btn-secondary h-12" onClick={() => setRatingFor(index)}>
          {ratingLabels.rateBlock}
        </button>
      )}
      {ratingFor !== null && rating && ratingLabels && blocks[ratingFor] && (
        <BlockRating
          key={blocks[ratingFor].id}
          data={rating}
          exercises={ratingBlocks[blocks[ratingFor].id] ?? []}
          onChange={(ex, change) => {
            const bid = blocks[ratingFor].id;
            setRatingBlocks((rb) => ({ ...rb, [bid]: (rb[bid] ?? []).map((x) => (x.id === ex ? change(x) : x)) }));
          }}
          blockName={blocks[ratingFor].name}
          labels={ratingLabels}
          onClose={() => setRatingFor(null)}
        />
      )}
      {block.lines.length > 0 && (
        <ul className="card flex flex-col gap-1 text-base">
          {block.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {(block.drawings ?? []).map((d) => (
        <figure key={d.id} className="card flex flex-col items-center gap-1">
          {d.url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={d.url} alt={d.label} className="max-h-[50vh] w-full object-contain" />
          )}
          <figcaption className="text-sm font-semibold">{d.label}</figcaption>
          {d.animation && (
            <PopupButton title={d.animation.title} closeLabel={labels.close} className="btn-secondary h-12 w-full" label={<>▶ {labels.animation}</>}>
              <ExerciseAnimation
                paths={d.animation.paths}
                repeatFromStep={d.animation.repeatFromStep}
                sections={d.animation.sections}
                stepText={d.animation.stepText}
                label={d.animation.alt}
              />
            </PopupButton>
          )}
        </figure>
      ))}
      {blocks[index + 1] && <p className="text-sm text-slate-500">{labels.nextBlock.replace("{name}", blocks[index + 1].name)}</p>}
    </div>
  );
}
