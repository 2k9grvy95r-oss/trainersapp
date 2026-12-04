"use client";

import { useState, useTransition } from "react";
import { saveMatchOverall } from "@/app/(app)/matches/actions";

// Interclub on one screen: one tap gives the overall score of a match; tapping the
// chosen score again removes it. Details stay on the match page.
export function MatchQuickScore({ matchId, value, label, savedText, errorText }: { matchId: string; value: number | null; label: string; savedText: string; errorText: string }) {
  const [score, setScore] = useState(value);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pick = (n: number) => {
    const next = score === n ? null : n;
    const before = score;
    setScore(next);
    start(async () => {
      const res = await saveMatchOverall(matchId, next).catch(() => ({ ok: false }));
      if (!res.ok) setScore(before);
      setNote(res.ok ? savedText : errorText);
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label={label} className="grid grid-cols-5 gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => {
          const on = score === n;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              aria-label={`${label}: ${n}`}
              disabled={pending}
              onClick={() => pick(n)}
              className={`h-11 rounded-xl border text-lg font-bold ${on ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-ink hover:border-brand/50"}`}
            >
              {n}
            </button>
          );
        })}
      </div>
      {note && (
        <span role="status" className="text-xs text-slate-500">
          {note}
        </span>
      )}
    </div>
  );
}
