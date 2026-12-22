import Link from "next/link";
import type { MatchView, SearchPerson } from "@/lib/tournament/engine.ts";
import { Handicap } from "./tournament-cards";

// Search results of a tournament as compact cards, the same on every tournament screen (Beheer,
// entering results, live page): one card per person with three boxes, "Plays", "Umpires" and
// "Series". Rendered on the server (Beheer) and in the browser (the other two), so it has no hooks.

export type SearchT = (key: string, values?: Record<string, string | number>) => string;

type Props = {
  people: SearchPerson[];
  matches: MatchView[];
  t: SearchT;
  /** Link to a series (Beheer), or a click on a series (live page). */
  seriesHref?: (seriesId: string) => string;
  onSeries?: (seriesId: string) => void;
  /** Enter a result (entering results). */
  onEnter?: (m: MatchView) => void;
  /** Close the results. */
  closeHref?: string;
  onClose?: () => void;
  /** Favourites (live page): a star on each player card. */
  fav?: Fav;
  /** Another heading and empty text (the favourites list). */
  title?: string;
  empty?: string;
};

export type Fav = { has: (key: string) => boolean; toggle: (p: SearchPerson) => void; star: string; unstar: string };

const Table = ({ n }: { n: number | null }) =>
  n ? <span className="rounded-md bg-ink px-1.5 py-px text-xs font-black text-white">{n}</span> : null;

const opponent = (m: MatchView, ids: Set<string>) => (ids.has(m.player1_id ?? "") ? m.player2 : m.player1)?.name ?? "…";

function Box({ label, tone, children }: { label: string; tone: "play" | "ump" | "plain"; children: React.ReactNode }) {
  const bg = tone === "play" ? "bg-emerald-50" : tone === "ump" ? "bg-amber-50" : "bg-slate-50";
  return (
    <div className={`flex min-w-0 items-baseline gap-3 rounded-xl p-2.5 sm:block ${bg}`}>
      <div className="w-16 shrink-0 text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:w-auto">{label}</div>
      <div className="min-w-0 text-sm sm:mt-1">{children}</div>
    </div>
  );
}

function SeriesChip({ s, t, seriesHref, onSeries }: { s: SearchPerson["series"][number]; t: SearchT } & Pick<Props, "seriesHref" | "onSeries">) {
  const text = s.group ? `${s.name} · ${t("group", { n: s.group })}` : s.name;
  const cls = `inline-block rounded-lg px-2 py-0.5 text-xs font-bold ${s.group ? "bg-sky-100 text-sky-800" : "bg-slate-200/70 text-slate-600"} ${s.absent ? "line-through opacity-60" : ""}`;
  const title = s.absent ? t("absent") : s.stage === "registration" ? t("notDrawn") : undefined;
  if (seriesHref) return <Link href={seriesHref(s.id)} className={`${cls} hover:ring-2 hover:ring-brand`} title={title}>{text}</Link>;
  if (onSeries) return <button type="button" onClick={() => onSeries(s.id)} className={`${cls} hover:ring-2 hover:ring-brand`} title={title}>{text}</button>;
  return <span className={cls} title={title}>{text}</span>;
}

function PersonCard({ p, t, seriesHref, onSeries, onEnter, fav }: { p: SearchPerson; t: SearchT } & Pick<Props, "seriesHref" | "onSeries" | "onEnter" | "fav">) {
  const ids = new Set(p.series.map((s) => s.entry_id ?? ""));
  const play = p.playing ?? p.next;
  const ump = p.umpire[0];
  const group = p.series.find((s) => s.group);
  return (
    <div className="card flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-lg font-extrabold">{p.name}</div>
          {p.club && <div className="truncate text-xs text-slate-500">{p.club}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${p.official ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
            {p.official ? t("official") : t("player", { n: p.series.length })}
          </span>
          {fav && !p.official && (
            <button type="button" onClick={() => fav.toggle(p)} aria-pressed={fav.has(p.key)} aria-label={fav.has(p.key) ? fav.unstar : fav.star}
              title={fav.has(p.key) ? fav.unstar : fav.star}
              className={`grid h-9 w-9 place-items-center rounded-full text-xl ${fav.has(p.key) ? "bg-amber-100 text-amber-500" : "bg-slate-100 text-slate-400 hover:text-amber-500"}`}>
              {fav.has(p.key) ? "★" : "☆"}
            </button>
          )}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Box label={t("plays")} tone={play ? "play" : "plain"}>
          {play ? (
            <>
              <div className="font-bold">
                {p.playing ? <>{t("now")} <Table n={play.table_no} /></> : t("next", { number: play.number })}
              </div>
              <div className="text-xs text-slate-600">
                {t("against", { name: opponent(play, ids) })}
                {p.playing ? ` · ${t("matchNo", { number: play.number })}` : <> · {play.series}{play.group_table ? <> · <Table n={play.group_table} /></> : null}</>}
              </div>
            </>
          ) : <span className="text-slate-400">–</span>}
        </Box>
        <Box label={t("umpires")} tone={ump ? "ump" : "plain"}>
          {ump ? (
            <>
              <div className="font-bold">
                {ump.status === "playing" ? <>{t("now")} <Table n={ump.table_no} /></> : t("soon", { number: ump.number })}
              </div>
              <div className="text-xs text-slate-600">
                {ump.status === "playing" ? `${t("matchNo", { number: ump.number })} · ` : `${ump.series} · `}
                {ump.player1?.name ?? "…"} – {ump.player2?.name ?? "…"}
                {ump.status !== "playing" && ump.group_table ? <> · <Table n={ump.group_table} /></> : null}
              </div>
              {p.umpire.length > 1 && <div className="text-xs text-slate-500">{t("moreUmpire", { n: p.umpire.length - 1 })}</div>}
            </>
          ) : <span className="text-slate-400">–</span>}
        </Box>
        <Box label={t("series")} tone="plain">
          {p.series.length ? (
            <div className="flex flex-wrap gap-1">
              {p.series.map((s) => <SeriesChip key={s.id} s={s} t={t} seriesHref={seriesHref} onSeries={onSeries} />)}
            </div>
          ) : <span className="text-slate-400">–</span>}
        </Box>
      </div>
      {(onEnter && play) || (group && (seriesHref || onSeries)) ? (
        <div className="flex flex-wrap gap-2">
          {onEnter && play && play.player1 && play.player2 && (
            <button type="button" className="btn-primary px-3 py-1 text-sm" onClick={() => onEnter(play)}>{t("enter", { number: play.number })}</button>
          )}
          {group && seriesHref && <Link href={seriesHref(group.id)} className="btn-secondary px-3 py-1 text-sm">{t("viewGroup", { n: group.group! })}</Link>}
          {group && !seriesHref && onSeries && (
            <button type="button" className="btn-secondary px-3 py-1 text-sm" onClick={() => onSeries(group.id)}>{t("viewGroup", { n: group.group! })}</button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function MatchCard({ m, t, onEnter }: { m: MatchView; t: SearchT; onEnter?: (m: MatchView) => void }) {
  const score = m.status === "done" ? (m.walkover === 1 ? t("walkover") : m.sets.map((x) => x.join("-")).join(" ")) : null;
  return (
    <div className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-lg font-extrabold">{t("matchNo", { number: m.number })}</div>
        <span className="text-xs text-slate-500">{m.series} · {m.stage}</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Box label={t("players")} tone="plain"><b>{m.player1?.name ?? "…"} – {m.player2?.name ?? "…"}</b>{m.status !== "done" && <> <Handicap m={m} t={t} /></>}</Box>
        <Box label={t("status")} tone={m.status === "playing" ? "play" : "plain"}>
          {m.status === "playing" ? <b>{t("now")} <Table n={m.table_no} /></b> : score ? <b>{score}</b> : <span className="text-slate-600">{t("toPlay")}</span>}
        </Box>
        <Box label={t("umpires")} tone={m.umpire ? "ump" : "plain"}>{m.umpire ? <b>{m.umpire.name}</b> : <span className="text-slate-400">–</span>}</Box>
      </div>
      {onEnter && m.player1 && m.player2 && (
        <div><button type="button" className="btn-primary px-3 py-1 text-sm" onClick={() => onEnter(m)}>{m.status === "done" ? t("change") : t("enter", { number: m.number })}</button></div>
      )}
    </div>
  );
}

export function TournamentSearchResults({ people, matches, t, seriesHref, onSeries, onEnter, closeHref, onClose, fav, title, empty }: Props) {
  return (
    <section className="flex flex-col gap-2" aria-label={title ?? t("results")}>
      <div className="flex items-center justify-between gap-2">
        <h2>{title ?? t("results")}</h2>
        {closeHref && <Link href={closeHref} className="text-sm text-slate-500 hover:text-brand" aria-label={t("close")}>✕</Link>}
        {!closeHref && onClose && <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-brand" aria-label={t("close")}>✕</button>}
      </div>
      {!people.length && !matches.length && <p className="card text-sm text-slate-600">{empty ?? t("nothing")}</p>}
      <div className="grid gap-3 xl:grid-cols-2">
        {matches.map((m) => <MatchCard key={m.id} m={m} t={t} onEnter={onEnter} />)}
        {people.map((p) => <PersonCard key={p.key} p={p} t={t} seriesHref={seriesHref} onSeries={onSeries} onEnter={onEnter} fav={fav} />)}
      </div>
    </section>
  );
}
