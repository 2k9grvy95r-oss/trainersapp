"use client";

import { useRef, useState } from "react";
import { findOpponents } from "@/app/(app)/matches/actions";
import { flag } from "@/lib/countries";

export type OpponentHit = { key: string; name: string; country: string; club: string | null; ranking: string | null; ranking_be: string | null };

type Texts = {
  opponent: string;
  search: string;
  change: string;
  newForeign: string;
  name: string;
  country: string;
  club: string;
  ranking: string;
  rankingHelp: string;
  rankingBe: string;
  rankingBeHelp: string;
  freeText: string;
  noHits: string;
};

// Pick the opponent of a game typed by hand: a Belgian player from TabT, a foreign opponent
// made earlier, or a new foreign opponent. Without a pick, the typed name is kept as text
// (as before), but then the game does not count in head-to-head.
export function OpponentPicker({
  texts,
  countries,
  initial,
}: {
  texts: Texts;
  countries: { code: string; name: string }[];
  initial?: { key: string | null; name: string | null; country: string | null };
}) {
  const [query, setQuery] = useState(initial?.key ? "" : (initial?.name ?? ""));
  const [hits, setHits] = useState<OpponentHit[] | null>(null);
  const [picked, setPicked] = useState<{ key: string; name: string; country: string } | null>(
    initial?.key ? { key: initial.key, name: initial.name ?? "", country: initial.country ?? "BE" } : null,
  );
  const [creating, setCreating] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Search while typing (after a short pause).
  const type = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 2) {
      setHits(null);
      return;
    }
    timer.current = setTimeout(async () => {
      const rows = await findOpponents(value).catch(() => []);
      setHits(rows);
    }, 300);
  };

  const label = "flex flex-col gap-1 text-sm font-medium";

  if (picked)
    return (
      <div className={`${label} sm:col-span-2`}>
        {texts.opponent}
        <input type="hidden" name="opponent_key" value={picked.key} />
        <span className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
          <span className="flex-1">
            {picked.country !== "BE" ? `${flag(picked.country)} ` : ""}
            {picked.name}
          </span>
          <button type="button" onClick={() => setPicked(null)} className="text-sm text-brand hover:underline">
            {texts.change}
          </button>
        </span>
      </div>
    );

  if (creating)
    return (
      <fieldset className="grid gap-2 rounded-2xl border border-slate-200 p-3 sm:col-span-2 grid-cols-1 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">{texts.newForeign}</legend>
        <input type="hidden" name="new_opponent" value="1" />
        <label className={label}>
          {texts.name}
          <input name="new_name" required minLength={2} defaultValue={query} className="input" />
        </label>
        <label className={label}>
          {texts.country}
          <select name="new_country" required defaultValue="NL" className="input">
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {flag(c.code)} {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {texts.club}
          <input name="new_club" className="input" />
        </label>
        <label className={label}>
          {texts.ranking}
          <input name="new_ranking" placeholder={texts.rankingHelp} className="input" />
        </label>
        <label className={`${label} sm:col-span-2`}>
          {texts.rankingBe}
          <input name="new_ranking_be" placeholder="B4" className="input max-w-32 uppercase" />
          <span className="text-xs font-normal text-slate-500">{texts.rankingBeHelp}</span>
        </label>
        <button type="button" onClick={() => setCreating(false)} className="self-start text-sm text-brand hover:underline">
          ← {texts.search}
        </button>
      </fieldset>
    );

  return (
    <div className={`${label} sm:col-span-2`}>
      {texts.opponent}
      <input
        name="opponent_name"
        value={query}
        onChange={(e) => type(e.target.value)}
        placeholder={texts.search}
        autoComplete="off"
        className="input"
      />
      {hits && (
        <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm font-normal">
          {hits.map((h) => (
            <li key={h.key}>
              <button
                type="button"
                onClick={() => {
                  setPicked({ key: h.key, name: h.name, country: h.country });
                  setHits(null);
                }}
                className="flex w-full flex-wrap items-baseline gap-x-2 px-3 py-2 text-left hover:bg-slate-50"
              >
                <span className="font-medium">
                  {h.country !== "BE" ? `${flag(h.country)} ` : ""}
                  {h.name}
                </span>
                <span className="text-xs text-slate-500">
                  {[h.club, h.ranking, h.ranking_be ? `≈ ${h.ranking_be}` : null].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="px-3 py-2 text-slate-500">{texts.noHits}</li>}
        </ul>
      )}
      <span className="flex flex-wrap gap-x-3 text-xs font-normal text-slate-500">
        <button type="button" onClick={() => setCreating(true)} className="font-semibold text-brand hover:underline">
          + {texts.newForeign}
        </button>
        <span>{texts.freeText}</span>
      </span>
    </div>
  );
}
