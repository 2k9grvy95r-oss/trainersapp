import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteFitness } from "@/app/(app)/together-actions";
import { testName, type FitnessTest } from "@/lib/fitness";

type Row = { id: string; test_id: string; tested_on: string; value: number };

// Evolution of a player per physical test: line, best result and the list.
export async function FitnessHistory({ supabase, playerId, staff }: { supabase: SupabaseClient; playerId: string; staff: boolean }) {
  const t = await getTranslations("together");
  const format = await getFormatter();
  const locale = await getLocale();
  const [{ data: tests }, { data: results }] = await Promise.all([
    supabase.from("fitness_test").select("id, code, name_nl, name_fr, name_en, unit, lower_is_better").order("sort"),
    supabase.from("fitness_result").select("id, test_id, tested_on, value").eq("player_id", playerId).order("tested_on"),
  ]);
  const rows = (results ?? []) as Row[];
  if (!rows.length) return <p className="card text-sm text-slate-600">{t(staff ? "noTestsStaff" : "noTests")}</p>;
  const num = (v: number) => format.number(Number(v), { maximumFractionDigits: 2 });
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric" });
  const W = 320, H = 90, pad = 12;

  return (
    <>
      {((tests ?? []) as FitnessTest[]).map((test) => {
        const own = rows.filter((r) => r.test_id === test.id);
        if (!own.length) return null;
        const vs = own.map((r) => Number(r.value));
        const best = test.lower_is_better ? Math.min(...vs) : Math.max(...vs);
        const lo = Math.min(...vs), span = Math.max(...vs) - lo || 1;
        const t0 = Date.parse(own[0].tested_on), time = Date.parse(own[own.length - 1].tested_on) - t0 || 1;
        const x = (r: Row) => pad + ((Date.parse(r.tested_on) - t0) / time) * (W - 2 * pad);
        // Up is always better, also for the sprint.
        const y = (v: number) => {
          const part = (v - lo) / span;
          return pad + (test.lower_is_better ? part : 1 - part) * (H - 2 * pad);
        };
        const last = vs[vs.length - 1], before = vs[vs.length - 2];
        const better = before == null || last === before ? null : last < before === test.lower_is_better;
        return (
          <section key={test.id} className="card flex flex-col gap-2 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{testName(test, locale)}</h2>
              <span className="shrink-0 text-lg font-bold">
                {num(last)} {test.unit}
                {better !== null && <span className={`ml-1 text-sm ${better ? "text-emerald-700" : "text-red-700"}`}>{better ? "▲" : "▼"}</span>}
              </span>
            </div>
            {own.length > 1 && (
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={own.map((r) => `${date(r.tested_on)}: ${num(r.value)} ${test.unit}`).join(", ")}>
                <path d={own.map((r, i) => `${i ? "L" : "M"}${x(r).toFixed(1)},${y(Number(r.value)).toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-brand" />
                {own.map((r) => <circle key={r.id} cx={x(r)} cy={y(Number(r.value))} r="4" className="fill-brand" />)}
              </svg>
            )}
            <p className="text-xs text-slate-600">{t("best", { value: `${num(best)} ${test.unit}`.trim() })}</p>
            <details>
              <summary className="cursor-pointer text-xs text-brand">{t("allResults", { n: own.length })}</summary>
              <ul className="mt-1 flex flex-col divide-y divide-slate-100">
                {[...own].reverse().map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-1">
                    <span>{date(r.tested_on)}</span>
                    <span className="flex items-center gap-3">
                      {num(r.value)} {test.unit}
                      {staff && (
                        <form action={deleteFitness} data-confirm>
                          <input type="hidden" name="id" value={r.id} />
                          <input type="hidden" name="back" value={`/players/${playerId}?tab=tests`} />
                          <button className="text-red-700" aria-label={t("remove")}>×</button>
                        </form>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </section>
        );
      })}
    </>
  );
}
