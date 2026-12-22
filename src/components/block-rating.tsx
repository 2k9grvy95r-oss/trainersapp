"use client";

import { useRef, useState } from "react";
import { enqueue, send, tryAgainLater } from "@/lib/offline-queue";

// Rating during the training (Nico, 2026-12-04): when a block ends in the timer, a short
// sheet asks for the group score of its exercises and who stood out. The same rules as
// "Na de training" (lib/evaluate.ts): the group score counts for everyone who is there,
// a tapped player gets an own score one higher ("beter") or one lower ("moeite").

export type RatingExercise = { id: string; label: string; title: string; stars: number | null; own: Record<string, number> };
export type RatingData = {
  trainingId: string;
  players: { id: string; name: string }[];
  blocks: Record<string, RatingExercise[]>; // block id -> exercises
};
export type RatingLabels = {
  title: string;
  groupScore: string;
  help: string;
  better: string;
  struggled: string;
  done: string;
  saved: string;
  offline: string;
  error: string;
  firstGroup: string;
};

export function BlockRating({
  data,
  exercises,
  onChange,
  blockName,
  labels,
  onClose,
}: {
  data: RatingData;
  exercises: RatingExercise[];
  onChange: (ex: string, change: (x: RatingExercise) => RatingExercise) => void;
  blockName: string;
  labels: RatingLabels;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const chain = useRef<Promise<void>>(Promise.resolve());

  const save = (kind: string, fields: Record<string, string>) => {
    const entries: [string, string][] = [["training_id", data.trainingId], ...Object.entries(fields)];
    chain.current = chain.current.then(async () => {
      try {
        if (!navigator.onLine) throw new Error("offline");
        const res = await send(kind, entries);
        if (tryAgainLater(res.status)) throw new Error("offline");
        setNote(res.ok ? labels.saved : labels.error);
      } catch {
        enqueue({ kind, entries, path: location.pathname });
        setNote(labels.offline);
      }
    });
  };

  const update = onChange;

  const setGroup = (ex: string, stars: number) => {
    update(ex, (x) => ({ ...x, stars }));
    save("groupScore", { training_exercise_id: ex, stars: String(stars) });
  };

  const tap = (x: RatingExercise, player: string) => {
    if (!x.stars) return;
    const better = Math.min(5, x.stars + 1);
    const worse = Math.max(1, x.stars - 1);
    const cur = x.own[player];
    // group -> better -> struggled -> group
    const next = cur === undefined ? better : cur > x.stars || (cur === 5 && x.stars === 5) ? worse : undefined;
    update(x.id, (e) => {
      const own = { ...e.own };
      if (next === undefined) delete own[player];
      else own[player] = next;
      return { ...e, own };
    });
    save("playerScore", { training_exercise_id: x.id, player_id: player, stars: next === undefined ? "" : String(next) });
  };

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/60" role="dialog" aria-modal="true" aria-label={`${labels.title} ${blockName}`}>
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white p-4 pb-8">
        <div className="mx-auto h-1.5 w-11 rounded-full bg-slate-300" aria-hidden="true" />
        <div>
          <h2 className="text-lg font-bold">
            {labels.title} {blockName}
          </h2>
          <p className="text-sm text-slate-600">{labels.help}</p>
        </div>
        {exercises.map((x) => (
          <div key={x.id} className="flex flex-col gap-2">
            <p className="font-semibold">
              {x.label} {x.title && <span className="font-normal text-slate-600">· {x.title}</span>}
            </p>
            <span className="text-sm font-medium">{labels.groupScore}</span>
            <div role="group" aria-label={`${labels.groupScore} ${x.label}`} className="grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={x.stars === n}
                  aria-label={`${labels.groupScore}: ${n}`}
                  onClick={() => setGroup(x.id, n)}
                  className={`h-11 rounded-xl border text-lg font-bold ${x.stars === n ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-ink"}`}
                >
                  {n}
                </button>
              ))}
            </div>
            {!x.stars ? (
              <p className="text-xs text-slate-500">{labels.firstGroup}</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {data.players.map((p) => {
                  const own = x.own[p.id];
                  const kind = own === undefined ? null : own > x.stars! || (own === 5 && x.stars === 5) ? "better" : "struggled";
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => tap(x, p.id)}
                      className={`flex min-h-12 items-center justify-between gap-1 rounded-2xl border-2 px-3 text-left text-sm font-bold ${
                        kind === "better" ? "border-brand bg-teal-50" : kind === "struggled" ? "border-orange-600 bg-orange-50" : "border-slate-100 bg-slate-50"
                      }`}
                    >
                      <span className="truncate">{p.name}</span>
                      {kind && <span className={`text-xs ${kind === "better" ? "text-brand" : "text-orange-700"}`}>{kind === "better" ? labels.better : labels.struggled}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        {note && (
          <p role="status" className="text-center text-sm font-semibold text-brand">
            {note}
          </p>
        )}
        <button type="button" onClick={onClose} className="btn-primary h-12 text-base">
          {labels.done}
        </button>
      </div>
    </div>
  );
}
