import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { RuleLink } from "@/components/rule-link";
import { pickRound, seasonRounds, type SeasonMatch } from "@/lib/club";
import { loadSheets, type Sheet } from "@/lib/interclub-sheets";
import { matchOrder, orderKind, winsNeeded, type OrderKind, type Side } from "@/lib/match-order";
import { dayDate, todayBrussels } from "@/lib/volunteer";

// Five minutes of rest: after 8 of the 16 games (C.6.4), after the third single in the Superdivisie (S.2.2).
const BREAK_AFTER: Partial<Record<OrderKind, number>> = { men: 8, super: 3 };
const LETTERS = { home: ["A", "B", "C"], away: ["X", "Y", "Z"] };

// One A4 per match to take along: both lineups, who plays whom in which order, room for the sets, and who umpires.
export default async function InterclubOrderPage({ params, searchParams }: PageProps<"/club/[club]/interclub/order">) {
  const { club } = await params;
  const sp = await searchParams;
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: manage }, { data: seasonMatches }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.rpc("interclub_season_matches", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const round = pickRound(seasonRounds((seasonMatches ?? []) as SeasonMatch[]), todayBrussels(), typeof sp.round === "string" ? sp.round : undefined);
  const all = round ? await loadSheets(supabase, club, round, !!manage) : [];
  const kindOf = (m: Sheet) => orderKind({ category: round!.category, division: m.division, size: round!.matches.find((x) => x.event_id === m.id)?.size });
  const sheets = all.flatMap((m) => {
    const kind = kindOf(m);
    return kind ? [{ ...m, kind }] : [];
  });
  const others = all.filter((m) => !kindOf(m)); // the province has its own way of playing
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  const label = (kind: OrderKind, side: Side, position: number) =>
    kind === "super" || kind === "cupBelgium" ? LETTERS[side][position - 1] : String(position);

  function sheet(m: Sheet & { kind: OrderKind }) {
    const ours: Side = m.is_home === false ? "away" : "home";
    const nameOf = (side: Side, position: number) => (side === ours ? m.players.find((p) => p.position === position) : undefined);
    const size = m.kind === "men" ? 4 : 3;
    const teams: Record<Side, string> = ours === "home" ? { home: m.team ?? "", away: m.opponent ?? "" } : { home: m.opponent ?? "", away: m.team ?? "" };
    const wins = winsNeeded(m.kind);
    const cell = "border border-slate-400 px-1 py-1 print:py-[3px]";
    return (
      <section key={m.id} aria-label={m.team ?? ""} className="card flex flex-col gap-2 text-sm break-after-page last:break-after-auto print:border-0 print:p-px print:shadow-none print:ring-0">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">{teams.home} – {teams.away}</h2>
          {m.draft && <span className="chip shrink-0 text-xs">{t("draft")}</span>}
        </div>
        <p className="text-xs text-slate-600">{day(m.date)} {m.time ?? ""}{m.division ? ` · ${m.division}` : ""}{m.captain ? ` · ${t("captain")}: ${m.captain}` : ""}</p>
        <div className="grid grid-cols-2 gap-2">
          {(["home", "away"] as const).map((side) => (
            <table key={side} className="w-full table-fixed border-collapse text-xs">
              <caption className="pb-1 text-left font-semibold">{t(side)}: {teams[side]}</caption>
              <tbody>
                {Array.from({ length: size }, (_, i) => {
                  const p = nameOf(side, i + 1);
                  return (
                    <tr key={i}>
                      <td className={`${cell} w-6 text-center font-semibold`}>{label(m.kind, side, i + 1)}</td>
                      <td className={`${cell} h-7`}>{p?.name}{p?.ranking ? ` (${p.ranking})` : ""}</td>
                      <td className={`${cell} w-16 text-right tabular-nums text-slate-600`}>{p?.number}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
        </div>
        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[36rem] border-collapse text-xs print:min-w-0">
            <thead>
              <tr className="bg-slate-100 text-left">
                <th className={cell}>{t("orderNr")}</th>
                <th className={`${cell} w-[21%]`}>{t("home")}</th>
                <th className={`${cell} w-[21%]`}>{t("away")}</th>
                {m.kind === "cupHandicap" && <th className={cell}>{t("orderHandicap")}</th>}
                {[1, 2, 3, 4, 5].map((n) => <th key={n} className={`${cell} w-10 text-center`}>{t("orderSet", { n })}</th>)}
                <th className={`${cell} w-14 text-center`}>{t("orderResult")}</th>
                <th className={cell}>{t("orderUmpire")}</th>
              </tr>
            </thead>
            <tbody>
              {matchOrder(m.kind).map((g) => {
                const umpire = g.umpire && nameOf(g.umpire.side, g.umpire.position);
                const who = (side: Side, position: number) => (
                  <><b>{label(m.kind, side, position)}</b> {nameOf(side, position)?.name}</>
                );
                return (
                  <Fragment key={g.n}>
                    <tr>
                      <td className={`${cell} text-center`}>{g.n}</td>
                      <td className={cell}>{g.double ? <b>{t("orderDouble")}</b> : who("home", g.home)}</td>
                      <td className={cell}>{g.double ? <b>{t("orderDouble")}</b> : who("away", g.away)}</td>
                      {m.kind === "cupHandicap" && <td className={cell} />}
                      {[1, 2, 3, 4, 5].map((n) => <td key={n} className={cell} />)}
                      <td className={cell} />
                      <td className={cell}>{g.umpire && <>{umpire ? umpire.name : `${t(g.umpire.side)} ${label(m.kind, g.umpire.side, g.umpire.position)}`}</>}</td>
                    </tr>
                    {BREAK_AFTER[m.kind] === g.n && (
                      <tr><td colSpan={10} className={`${cell} bg-slate-100 text-center`}>{t("orderBreak")}</td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <ul className="list-disc pl-5 text-xs text-slate-600">
          <li>{t("orderHandIn")}</li>
          {(m.kind === "three" || m.kind === "cupBelgium") && <li>{t(m.kind === "three" ? "orderDoubleHelp" : "orderDoubleCup")}</li>}
          {wins && <li>{t("orderWins", { n: wins })}</li>}
          <li>{t("orderUmpireHelp")}</li>
        </ul>
        {m.note && <p className="text-xs">{m.note}</p>}
      </section>
    );
  }

  const back = `/club/${club}/interclub?tab=week${round ? `&round=${encodeURIComponent(round.key)}` : ""}`;
  return (
    <div className="flex flex-col gap-4 print:gap-0">
      <div className="flex flex-col gap-3 print:hidden">
        <div>
          <h1 className="page-title">{t("orderTitle")}</h1>
          <p className="page-sub">{clubRow.name}{round && <> · {t(`category_${round.category}`)}{round.week && <> · {t("round", { n: round.week.replace(/^0+(?=\d)/, "") })}</>}</>}</p>
        </div>
        <TabBack href={back} label={t("title")} tab={null} />
        <p className="text-xs text-slate-500">
          {t("orderHelp")} <RuleLink rule="matchOrder" label={t("rule")} /> · <RuleLink rule="umpires" label={t("rule")} />
        </p>
        <div className="flex flex-wrap gap-2">
          {sheets.length > 0 && <PrintButton label={t("print")} />}
          {round?.category === "cup" && <Link href="/matches/handicap" className="btn-secondary">{t("handicapTitle")}</Link>}
        </div>
      </div>
      {all.length === 0 && <p className="card text-sm text-slate-600">{t(manage ? "noMatches" : "noPublished")}</p>}
      {others.length > 0 && <p className="card text-sm text-slate-600 print:hidden">{t("orderOther", { teams: others.map((m) => m.team).join(", ") })}</p>}
      {sheets.map(sheet)}
    </div>
  );
}
