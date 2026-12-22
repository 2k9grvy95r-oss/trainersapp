import type { ReactNode } from "react";
import type { MatchView, seriesView } from "@/lib/tournament/engine.ts";

// The tournament layout Nico chose (2026-12-21): a hall plan with a tile per table for the matches
// at a table, and cards with coloured boxes for everything else (green = plays, amber = umpire,
// grey = info), the same as the search results. Used on the result entry screen and the live page,
// on laptop and phone; new tournament screens use these too. No hooks: also fine on the server.

export type CardsT = (key: string, values?: Record<string, string | number>) => string;
type Group = ReturnType<typeof seriesView>["groups"][number];

/** Minutes after which a match at a table counts as long (amber tile). */
export const LONG_MINUTES = 20;

export const TableBadge = ({ n, big }: { n: number | null | undefined; big?: boolean }) =>
  n ? <span className={`inline-block rounded-md bg-ink font-black text-white ${big ? "px-2.5 py-0.5 text-lg" : "px-1.5 py-px text-xs"}`}>{n}</span> : null;

export function CardBox({ label, tone, children }: { label: string; tone: "play" | "ump" | "plain"; children: ReactNode }) {
  const bg = tone === "play" ? "bg-emerald-50" : tone === "ump" ? "bg-amber-50" : "bg-slate-50";
  return (
    <div className={`flex min-w-0 items-baseline gap-3 rounded-xl p-2.5 sm:block ${bg}`}>
      <div className="w-16 shrink-0 text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:w-auto">{label}</div>
      <div className="min-w-0 text-sm sm:mt-1">{children}</div>
    </div>
  );
}

export const Chip = ({ children, tone = "series" }: { children: ReactNode; tone?: "series" | "play" | "wait" | "ump" }) => {
  const c = tone === "play" ? "bg-emerald-100 text-emerald-800" : tone === "ump" ? "bg-amber-100 text-amber-800" : tone === "wait" ? "bg-slate-100 text-slate-600" : "bg-sky-100 text-sky-800";
  return <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-bold ${c}`}>{children}</span>;
};

const minutes = (m: MatchView, now: Date) => (m.called_at ? Math.max(0, Math.round((now.getTime() - new Date(m.called_at).getTime()) / 60000)) : 0);
// Names are "LAST FIRST", and a last name can have several words (VAN DE PUTTE): show it whole, cut off by CSS.
const lastName = (name: string | undefined | null) => name ?? "…";
const setsWon = (m: MatchView) => {
  const a = m.sets.filter(([x, y]) => x > y).length;
  return `${a}-${m.sets.length - a}`;
};
export const resultText = (m: MatchView, t: CardsT) =>
  m.walkover === 1 ? t("walkover") : `${setsWon(m)} (${m.sets.map(([a, b]) => `${a}-${b}`).join(" ")})`;

/** Where a match belongs: series, group or round, and its number. */
export const matchWhere = (m: MatchView, t: CardsT) =>
  [m.series, m.group_number ? t("group", { n: m.group_number }) : m.stage, t("matchNo", { number: m.number })].join(" · ");

/** Handicap: the points on the board before each set. Nothing for a normal match. */
export const Handicap = ({ m, t }: { m: MatchView; t: (key: "handicap", values: { a: number; b: number }) => string }) =>
  m.handicap ? <span className="rounded bg-violet-100 px-1.5 text-xs font-bold text-violet-900">{t("handicap", { a: m.handicap[0], b: m.handicap[1] })}</span> : null;

/** The hall: one tile per table. Green = playing, amber = playing for a long time, dashed = free. */
export function HallPlan({ tables, playing, now, t, selected, onSelect, dim }: {
  tables: number; playing: MatchView[]; now: Date; t: CardsT;
  selected?: number | null; onSelect?: (table: number) => void;
  /** Tiles of matches that are filtered away are shown faded. */
  dim?: (m: MatchView) => boolean;
}) {
  const at = new Map(playing.map((m) => [m.table_no, m]));
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 sm:gap-2 lg:grid-cols-8 xl:grid-cols-10">
        {Array.from({ length: tables }, (_, i) => i + 1).map((n) => {
          const m = at.get(n);
          const long = m && minutes(m, now) >= LONG_MINUTES;
          const cls = m ? (long ? "border-amber-400 bg-amber-50" : "border-emerald-400 bg-emerald-50") : "border-dashed border-slate-300 bg-white";
          const body = (
            <>
              <div className="text-base font-black leading-none sm:text-lg">{n}</div>
              {m ? (
                <>
                  <div className="mt-1 truncate text-[11px] font-bold leading-tight sm:text-xs">{lastName(m.player1?.name)}</div>
                  <div className="truncate text-[11px] font-bold leading-tight sm:text-xs">{lastName(m.player2?.name)}</div>
                  <div className="truncate text-[10px] text-slate-500">{m.series} · {t("minutes", { n: minutes(m, now) })}</div>
                  <Handicap m={m} t={t} />
                </>
              ) : <div className="mt-1 text-xs text-slate-400">{t("free")}</div>}
            </>
          );
          const base = `min-h-[74px] rounded-xl border-2 p-1.5 text-left sm:min-h-[84px] sm:p-2 ${cls} ${m && dim?.(m) ? "opacity-40" : ""} ${selected === n ? "ring-2 ring-brand ring-offset-1" : ""}`;
          return onSelect ? (
            <button key={n} type="button" className={`${base} hover:ring-2 hover:ring-brand/50`} onClick={() => onSelect(n)} aria-pressed={selected === n}
              aria-label={m ? `${t("table", { n })}: ${m.player1?.name} – ${m.player2?.name}` : `${t("table", { n })}: ${t("free")}`}>
              {body}
            </button>
          ) : <div key={n} className={base}>{body}</div>;
        })}
      </div>
      <p className="text-xs text-slate-500">
        <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border-2 border-emerald-400 bg-emerald-50 align-middle" />{t("legendPlaying")}{" "}
        <span className="ml-2 mr-1 inline-block h-2.5 w-2.5 rounded-sm border-2 border-amber-400 bg-amber-50 align-middle" />{t("legendLong", { n: LONG_MINUTES })}{" "}
        <span className="ml-2 mr-1 inline-block h-2.5 w-2.5 rounded-sm border-2 border-dashed border-slate-300 align-middle" />{t("legendFree")}
        {onSelect ? ` · ${t("tapHint")}` : ""}
      </p>
    </div>
  );
}

/** One match as a card: at a table, still to play, or played. */
export function MatchCard({ m, t, now, note, actions }: { m: MatchView; t: CardsT; now?: Date; note?: string | null; actions?: ReactNode }) {
  return (
    <div className="card flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {m.status === "playing" ? <span className="rounded-lg bg-ink px-2.5 py-0.5 text-lg font-black text-white">{t("table", { n: m.table_no ?? 0 })}</span>
          : <span className="text-lg font-extrabold">{t("matchNo", { number: m.number })}</span>}
        <Chip>{m.status === "playing" ? matchWhere(m, t) : [m.series, m.group_number ? t("group", { n: m.group_number }) : m.stage].join(" · ")}</Chip>
      </div>
      <div className="font-bold">
        <span className={m.status === "done" && m.winner_id === m.player1_id ? "underline decoration-emerald-500 decoration-2" : ""}>{m.player1?.name ?? "…"}</span>
        {" – "}
        <span className={m.status === "done" && m.winner_id && m.winner_id === m.player2_id ? "underline decoration-emerald-500 decoration-2" : ""}>{m.player2?.name ?? "…"}</span>{" "}
        {m.status !== "done" && <Handicap m={m} t={t} />}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <CardBox label={t("umpire")} tone={m.umpire ? "ump" : "plain"}>{m.umpire ? <b>{m.umpire.name}</b> : <span className="text-slate-400">–</span>}</CardBox>
        {m.status === "playing" ? (
          <CardBox label={t("since")} tone="plain">
            <b>{m.called_at ? new Date(m.called_at).toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" }) : "–"}</b>
            {now && m.called_at ? <span className="text-slate-500"> · {t("minutes", { n: minutes(m, now) })}</span> : null}
          </CardBox>
        ) : m.status === "done" ? (
          <CardBox label={t("result")} tone="play"><b>{resultText(m, t)}</b></CardBox>
        ) : (
          <CardBox label={t("status")} tone="plain">
            {note ? <span className="text-amber-800">{note}</span> : <b>{t("readyToPlay")}</b>}
            {m.group_table ? <> · <TableBadge n={m.group_table} /></> : null}
          </CardBox>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A group as a card: standings and its matches. */
export function GroupCard({ g, series, t, qualifiers, actions, onMatch, enterLabel, changeLabel }: {
  g: Group; series?: string; t: CardsT; qualifiers?: number; actions?: ReactNode;
  /** Enter a result from the group (result entry screen), with the button texts. */
  onMatch?: (m: MatchView) => void; enterLabel?: string; changeLabel?: string;
}) {
  return (
    <div className="card flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2"><h2 className="text-lg font-extrabold">{t("group", { n: g.number })}</h2>{series && <Chip>{series}</Chip>}</div>
        {g.table_no ? <span className="rounded-lg bg-ink px-2 py-0.5 text-sm font-black text-white">{t("table", { n: g.table_no })}</span> : null}
      </div>
      <div className="grid gap-2 lg:grid-cols-2">
        <div className="rounded-xl bg-slate-50 p-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{t("standings")}</div>
          <table className="mt-1 w-full text-sm">
            <thead className="text-left text-[11px] text-slate-500">
              <tr><th className="w-5">#</th><th>{t("player")}</th><th className="text-right">{t("won")}</th><th className="text-right">{t("sets")}</th></tr>
            </thead>
            <tbody>
              {g.standings.map((r) => (
                <tr key={r.player_id} className={`border-t border-slate-200/70 ${r.withdrawn ? "text-slate-400" : qualifiers && r.rank <= qualifiers ? "font-semibold" : ""}`}>
                  <td>{r.rank}</td>
                  <td className="py-1">
                    <span className={r.withdrawn ? "line-through" : ""}>{r.player.name}</span>
                    <span className="ml-1 text-xs font-normal text-slate-500">{r.player.ranking}</span>
                    {r.withdrawn && <span className="ml-1 rounded bg-red-50 px-1 text-[11px] font-semibold text-red-700">{t("struck")}</span>}
                  </td>
                  <td className="text-right">{r.won}</td>
                  <td className="text-right text-slate-600">{r.gamesWon}-{r.gamesLost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-xl bg-slate-50 p-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{t("matches")}</div>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {g.matches.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="min-w-0">
                  <span className="text-slate-500">{m.group_match_no ?? m.number}.</span>{" "}
                  <span className={m.status === "done" && m.winner_id === m.player1_id ? "font-bold" : ""}>{lastName(m.player1?.name)}</span> –{" "}
                  <span className={m.status === "done" && m.winner_id && m.winner_id === m.player2_id ? "font-bold" : ""}>{lastName(m.player2?.name)}</span>{" "}
                  {m.status === "done" ? <b>{m.walkover === 1 ? t("walkover") : setsWon(m)}</b>
                    : m.status === "playing" ? <Chip tone="play">{t("table", { n: m.table_no ?? 0 })}</Chip>
                    : <Chip tone="wait">{t("toPlay")}</Chip>}
                  {m.status !== "done" && <> <Handicap m={m} t={t} /></>}
                  {m.status !== "done" && m.umpire && <span className="block text-xs text-amber-800">{t("umpireName", { name: m.umpire.name })}</span>}
                </span>
                {onMatch && m.player1 && m.player2 && (
                  <button type="button" className="btn-secondary px-2 py-0.5 text-xs" onClick={() => onMatch(m)}>
                    {m.status === "done" ? changeLabel : enterLabel}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
