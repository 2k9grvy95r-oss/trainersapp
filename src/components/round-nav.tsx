import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { dayDate, todayBrussels } from "@/lib/volunteer";
import { pickRound, type Round } from "@/lib/club";

// Choose the competition week: previous and next, and all weeks behind the title. Men, women,
// veterans and youth count their weeks separately, so each has its own row.
export async function RoundNav({ rounds, current, href, showComplete }: { rounds: Round[]; current: Round; href: string; showComplete: boolean }) {
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const short = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", timeZone: "UTC" });
  const range = (r: Round) => (r.from === r.to ? short(r.from) : `${short(r.from)} – ${short(r.to)}`);
  const link = (r: Round) => `${href}${href.includes("?") ? "&" : "?"}round=${encodeURIComponent(r.key)}`;
  const number = (r: Round) => r.week!.replace(/^0+(?=\d)/, "");
  const categories = [...new Set(rounds.map((r) => r.category))];
  const mine = rounds.filter((r) => r.category === current.category);
  const at = mine.indexOf(current);
  const prev = mine[at - 1];
  const next = mine[at + 1];
  const today = todayBrussels();
  const color = (r: Round) => {
    if (r === current) return "bg-brand text-white";
    if (!showComplete || r.to < today) return "bg-slate-100 text-slate-500";
    const done = r.matches.filter((m) => m.complete).length;
    return done === r.matches.length ? "bg-emerald-100 text-emerald-900" : done ? "bg-amber-100 text-amber-900" : "bg-white ring-1 ring-slate-200";
  };
  return (
    <nav aria-label={t("rounds")} className="flex flex-col gap-2 text-sm">
      {categories.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <Link key={c} href={link(pickRound(rounds.filter((r) => r.category === c), today)!)} aria-current={c === current.category ? "true" : undefined}
              className={`chip ${c === current.category ? "bg-brand text-white" : ""}`}>
              {t(`category_${c}`)}
            </Link>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-start gap-2">
        {prev ? <Link href={link(prev)} aria-label={t("prevRound")} className="chip justify-center">←</Link> : <span />}
        <details key={current.key} className="text-center">
          <summary className="cursor-pointer list-none">
            <span className="font-semibold">{current.week ? t("round", { n: number(current) }) : t("noRound")} ▾</span>
            <span className="block text-xs text-slate-600">{range(current)}</span>
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
            {mine.map((r) => (
              <Link key={r.key} href={link(r)} aria-current={r === current ? "true" : undefined} className={`rounded-lg px-2 py-1.5 ${color(r)}`}>
                <span className="font-semibold">{r.week ? t("round", { n: number(r) }) : t("noRound")}</span>
                <span className="block">{range(r)}</span>
              </Link>
            ))}
          </div>
          {showComplete && <p className="mt-1 text-xs text-slate-500">{t("roundLegend")}</p>}
        </details>
        {next ? <Link href={link(next)} aria-label={t("nextRound")} className="chip justify-center">→</Link> : <span />}
      </div>
    </nav>
  );
}
