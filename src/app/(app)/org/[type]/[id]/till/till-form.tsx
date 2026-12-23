"use client";

import { useState, type ReactNode } from "react";
import { centsInput, parseCents } from "@/lib/money";
import { countTill, DENOMINATIONS } from "@/lib/till";

export type TillTexts = { count: string; total: string; opening: string; openingHelp: string; takings: string; short: string; left: string; leftHelp: string; number: string };

/** The coins and notes, with the totals while typing. The database counts again when it is booked. */
export function TillForm({ action, opening, texts, locale, children }: {
  action: (fd: FormData) => Promise<void>; opening: number; texts: TillTexts; locale: string; children: ReactNode;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [start, setStart] = useState(centsInput(opening));
  const money = new Intl.NumberFormat(locale === "en" ? "en-GB" : `${locale}-BE`, { style: "currency", currency: "EUR" });
  const eur = (c: number) => money.format(c / 100);
  const total = countTill(counts);
  const begin = start.trim() ? parseCents(start) : 0;
  const takings = total - (Number.isFinite(begin) ? begin : 0);
  return (
    <form action={action} className="card flex flex-col gap-3 text-sm">
      <h2 className="font-semibold">{texts.count}</h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
        {DENOMINATIONS.map((d) => (
          <label key={d} className="flex items-center justify-between gap-2">
            <span className="w-16 text-right tabular-nums">{eur(d)}</span>
            <span aria-hidden>×</span>
            <input name={`n_${d}`} type="number" min={0} max={99999} inputMode="numeric" className="input w-20 py-1 text-right" placeholder="0"
              aria-label={`${texts.number} ${eur(d)}`} onChange={(e) => setCounts({ ...counts, [d]: Number(e.target.value) })} />
          </label>
        ))}
      </div>
      <div className="flex items-baseline justify-between border-t border-slate-200 pt-2">
        <span>{texts.total}</span><strong className="tabular-nums" data-testid="till-total">{eur(total)}</strong>
      </div>
      <label className="flex items-center justify-between gap-2">
        <span>{texts.opening}<span className="block text-xs text-slate-500">{texts.openingHelp}</span></span>
        <input name="opening" inputMode="decimal" className="input w-28 py-1 text-right" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <div className={`flex items-baseline justify-between rounded-lg p-2 ${takings < 0 && total > 0 ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-900"}`} aria-live="polite">
        <span>{takings < 0 && total > 0 ? texts.short : texts.takings}</span>
        <strong className="text-lg tabular-nums" data-testid="till-takings">{eur(total > 0 ? Math.abs(takings) : 0)}</strong>
      </div>
      <label className="flex items-center justify-between gap-2">
        <span>{texts.left}<span className="block text-xs text-slate-500">{texts.leftHelp}</span></span>
        <input name="left" inputMode="decimal" className="input w-28 py-1 text-right" placeholder={start || "0,00"} />
      </label>
      {children}
    </form>
  );
}
