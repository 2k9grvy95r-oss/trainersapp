"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { handicapRankings, handicapStart } from "@/lib/tournament/handicap";

type Player = { id: string; name: string; ranking: string };

/** Two players, or two rankings, and the points on the board before each set. */
export function HandicapCalculator({ players }: { players: Player[] }) {
  const t = useTranslations("interclub");
  const [women, setWomen] = useState(false);
  const [picked, setPicked] = useState<[string, string]>(["", ""]); // "r:C4" or "p:<id>"
  const rankings = handicapRankings(women);
  const rankingOf = (v: string) => (v.startsWith("p:") ? players.find((p) => p.id === v.slice(2))?.ranking : v.slice(2)) || null;
  const [a, b] = [rankingOf(picked[0]), rankingOf(picked[1])];
  const start = a && b ? handicapStart(a, b, women) : null;

  return (
    <section className="card flex flex-col gap-3">
      <div className="flex gap-4 text-sm">
        {[false, true].map((w) => (
          <label key={String(w)} className="flex min-h-10 items-center gap-2">
            <input type="radio" name="table" checked={women === w} onChange={() => { setWomen(w); setPicked(["", ""]); }} />
            {t(w ? "handicapWomen" : "handicapMen")}
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {([0, 1] as const).map((i) => (
          <div key={i} className="flex min-w-0 flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="label">{t("handicapPlayer", { n: i + 1 })}</span>
              <select className="input" aria-label={t("handicapPlayer", { n: i + 1 })} value={picked[i]} onChange={(e) => setPicked(i === 0 ? [e.target.value, picked[1]] : [picked[0], e.target.value])}>
                <option value="">{t("handicapChoose")}</option>
                <optgroup label={t("handicapRankings")}>
                  {rankings.map((r) => <option key={r} value={`r:${r}`}>{r}</option>)}
                </optgroup>
                {!women && players.length > 0 && (
                  <optgroup label={t("handicapClub")}>
                    {players.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name} ({p.ranking})</option>)}
                  </optgroup>
                )}
              </select>
            </label>
            <output aria-label={t("handicapPoints", { n: i + 1 })} className="grid h-20 place-items-center rounded-2xl bg-slate-900 text-4xl font-black tabular-nums text-white">
              {start ? start[i] : "–"}
            </output>
          </div>
        ))}
      </div>
      <p aria-live="polite" className="text-sm">
        {!start ? t("handicapPick") : start[0] === start[1] ? t("handicapEqual") : t("handicapResult", { points: Math.max(...start), n: start[0] > start[1] ? 1 : 2 })}
      </p>
    </section>
  );
}
