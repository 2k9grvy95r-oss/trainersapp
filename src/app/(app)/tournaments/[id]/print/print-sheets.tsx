"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import * as e from "@/lib/tournament/engine.ts";
import { load, view } from "@/lib/tournament/sync.ts";
import { photoUrl } from "@/lib/tournament/photo.ts";
import { WIDE } from "../../wide";

const WHAT = ["slips", "match", "playing", "groups", "report"] as const;
type PrintWhat = (typeof WHAT)[number];
type T = ReturnType<typeof useTranslations<"tournaments.print">>;

// Printed on A4, black and white. Only while this page is open (the style element goes with it).
const CSS = `
@page { size: A4; margin: 10mm; }
.tp { color: #000; font-size: 11pt; }
.tp * { box-sizing: border-box; }
.tp table { border-collapse: collapse; width: 100%; }
.tp td, .tp th { border: 1px solid #000; padding: 1.5mm; vertical-align: middle; }
.tp th { font-size: 8pt; font-weight: 600; text-align: center; }
.tp .name { font-weight: 700; }
.tp .sub { font-size: 8pt; }
.tp .c { text-align: center; }
.tp h2.part { font-size: 14pt; font-weight: 700; margin: 0 0 3mm; }
.tp .pagebreak { break-after: page; height: 0; }
.tp .sheets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4mm; padding: 0 1mm; }
.tp .slip { border: 1.5px solid #000; padding: 4mm; height: 128mm; break-inside: avoid; display: flex; flex-direction: column; gap: 3mm; overflow: hidden; background: #fff; }
.tp .slip table { table-layout: fixed; }
.tp .slip td:first-child { overflow: hidden; overflow-wrap: break-word; line-height: 1.15; }
.tp .slip td:first-child .name { font-size: 10pt; }
.tp .slip td.set, .tp .slip th.set { width: 7mm; text-align: center; height: 11mm; font-size: 7.5pt; padding: 0.5mm; }
.tp .slip .head { display: flex; justify-content: space-between; gap: 4mm; font-size: 9pt; }
.tp .slip .big { font-size: 13pt; font-weight: 700; }
.tp .slip .top { font-size: 12pt; font-weight: 700; }
.tp .slip .tafel { border: 1.5px solid #000; padding: 1mm 3mm; font-size: 14pt; font-weight: 700; white-space: nowrap; align-self: flex-start; }
.tp .slip .ump { font-size: 9pt; }
.tp .slip .sign { margin-top: auto; display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; font-size: 9pt; }
.tp .slip .sign div { border-top: 1px solid #000; padding-top: 1mm; height: 14mm; }
.tp .slip .foot { display: flex; justify-content: space-between; align-items: flex-end; font-size: 8pt; }
.tp .slip .foot .nr { font-size: 11pt; font-weight: 700; border: 1px solid #000; padding: 0.5mm 2mm; }
.tp .per-6 .slip { height: 86mm; padding: 3mm; gap: 1.5mm; }
.tp .per-6 .slip td.set, .tp .per-6 .slip th.set { height: 8mm; width: 6.5mm; font-size: 7pt; }
.tp .per-6 .slip .sign div { height: 9mm; }
.tp .per-8 .slip { height: 64mm; padding: 2.5mm; gap: 1mm; font-size: 9pt; }
.tp .per-8 .slip td.set, .tp .per-8 .slip th.set { height: 6.5mm; width: 6.5mm; font-size: 7pt; }
.tp .per-8 .slip td:first-child .name { font-size: 9pt; }
.tp .per-8 .slip td, .tp .per-8 .slip th { padding: 0.8mm 1.2mm; }
.tp .per-8 .slip .sub { font-size: 7pt; }
.tp .per-8 .slip .sign div { height: 6mm; font-size: 7.5pt; }
.tp .per-8 .slip .big, .tp .per-8 .slip .tafel { font-size: 11pt; }
.tp .per-8 .slip .top { font-size: 10pt; }
.tp .group { break-inside: avoid; margin-bottom: 8mm; }
.tp .group h2 { font-size: 13pt; font-weight: 700; margin: 0 0 2mm; display: flex; justify-content: space-between; }
.tp .group .x { background: repeating-linear-gradient(45deg, #000 0 1px, #fff 1px 5px); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.tp .group td.c { width: 12mm; height: 9mm; }
.tp .group .order { margin-top: 3mm; }
.tp .group .order td { height: 8mm; }
.tp .report-head h1 { font-size: 18pt; font-weight: 700; margin: 0 0 1mm; }
.tp .report { margin-top: 6mm; }
.tp .report h2 { font-size: 15pt; font-weight: 700; margin: 0 0 1mm; border-bottom: 2px solid #000; }
.tp .report h3 { font-size: 11pt; font-weight: 700; margin: 4mm 0 1.5mm; }
.tp .report .podium { display: flex; gap: 6mm; align-items: flex-start; margin-top: 3mm; }
.tp .report .podium table { width: auto; min-width: 80mm; }
.tp .report .podium img { max-width: 95mm; max-height: 75mm; object-fit: contain; border: 1px solid #000; }
.tp .report table.list td, .tp .report table.list th { padding: 1mm 2mm; font-size: 9.5pt; }
.tp .report .mini-groups { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; }
.tp .report .mini-groups table { break-inside: avoid; }
@media screen { .tp .paper { background: #fff; padding: 10mm; border-radius: 12px; box-shadow: 0 1px 3px rgb(0 0 0 / 0.1); } }
`;

const tableOf = (m: e.MatchView) => m.table_no ?? m.group_table ?? null;
const setsWon = (m: e.MatchView) => {
  const a = m.sets.filter(([x, y]) => x > y).length;
  return `${a}-${m.sets.length - a}`;
};
const setsText = (m: e.MatchView) => m.sets.map(([a, b]) => `${a}-${b}`).join(", ");
const winnerOf = (m: e.MatchView) => (m.winner_id === m.player1_id ? m.player1 : m.player2);
const loserOf = (m: e.MatchView) => (m.winner_id === m.player1_id ? m.player2 : m.player1);
/** Matches that still need a sheet: not played, both players known, not a bye. */
const open = (m: e.MatchView) => m.status !== "done" && !!m.player1 && !!m.player2 && m.walkover !== 2;

/**
 * Printable sheets of a tournament: match sheets (4, 6 or 8 per A4, per table or per series), group sheets
 * and the report (per series or the whole tournament). Uses the tournament as this laptop has it (also offline).
 * The print settings of the tournament are the standard; changing them here only changes this printout.
 * What to print comes from the address (?what=slips|match|playing|groups|report, &s=<series>, &m=<match>), read in
 * the browser: without internet the service worker serves the same saved page for every address.
 */
export function PrintSheets({ initial, supabaseUrl }: { initial: e.State; supabaseUrl: string }) {
  const t = useTranslations("tournaments.print");
  // Read after the first render: the saved page can be served for another address than it was made for.
  const [sp, setSp] = useState<URLSearchParams | null>(null);
  const ready = sp !== null;
  const what: PrintWhat = WHAT.find((w) => w === sp?.get("what")) ?? "slips";
  const seriesId = sp?.get("s") ?? null;
  const matchId = sp?.get("m") ?? null;
  const groupId = sp?.get("g") ?? null;
  const part = sp?.get("part"); // "groups" or "knockout": only that part
  const format = useFormatter();
  const id = initial.tournament.id;
  const [state, setState] = useState(initial);
  const [perPage, setPerPage] = useState(initial.tournament.print_per_page);
  const [order, setOrder] = useState(initial.tournament.print_order);
  const [table, setTable] = useState("");

  // What this laptop has (results not sent yet included) when it is at least as new as what the page brought.
  useEffect(() => {
    const local = load(id);
    if (local && (local.queue.length || local.state.tournament.revision >= initial.tournament.revision)) {
      setState(view(local.state.tournament.revision >= initial.tournament.revision ? local : { ...local, state: initial })); // eslint-disable-line react-hooks/set-state-in-effect -- read once from the laptop after the first render
    }
    setSp(new URLSearchParams(window.location.search));
  }, [id, initial]);

  const name = state.tournament.name;
  const all = state.series.filter((s) => s.stage !== "registration").map((s) => e.seriesView(state, s.id));
  const inSeries = seriesId ? all.filter((s) => s.id === seriesId) : all;
  const matchesOf = (s: (typeof all)[number]) => [...s.groups.flatMap((g) => g.matches), ...s.knockout];
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "long" });
  const time = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "short", timeStyle: "short" });

  let body: ReactNode = null;
  let label = "";
  let tables: (number | null)[] = [];
  const slipsWanted = what === "slips" || what === "match" || what === "playing";

  if (what === "match") {
    const m = state.matches.some((x) => x.id === matchId) ? e.matchView(state, matchId!) : null;
    if (m) {
      body = <Slips list={[m]} per={perPage} tournament={name} t={t} />;
      label = t("labelMatch", { series: m.series, number: m.number });
    }
  } else if (what === "playing") {
    const list = e.hallView(state).playing.sort((a, b) => (a.table_no ?? 0) - (b.table_no ?? 0));
    body = <Slips list={list} per={perPage} tournament={name} t={t} />;
    label = t("labelPlaying", { count: list.length });
  } else if (what === "slips") {
    const list = inSeries.flatMap(matchesOf).filter(open)
      .filter((m) => (!groupId || m.group_id === groupId) && (part !== "groups" || m.group_id) && (part !== "knockout" || m.round));
    tables = [...new Set(list.map(tableOf))].sort((a, b) => (a ?? 999) - (b ?? 999));
    const chosen = list.filter((m) => !table || String(tableOf(m) ?? "none") === table);
    const tableName = (n: number | null) => (n ? t("table", { n }) : t("noTable"));
    const parts = new Map<string, { title: string; list: e.MatchView[]; sort: number }>();
    for (const m of chosen) {
      const key = order === "reeks" ? m.series_id : String(tableOf(m) ?? "none");
      if (!parts.has(key)) {
        parts.set(key, order === "reeks"
          ? { title: m.series, list: [], sort: all.findIndex((s) => s.id === m.series_id) }
          : { title: tableName(tableOf(m)), list: [], sort: tableOf(m) ?? 999 });
      }
      parts.get(key)!.list.push(m);
    }
    const sorted = [...parts.values()].sort((a, b) => a.sort - b.sort);
    body = sorted.map((p, i) => (
      <div key={p.title}>
        {i > 0 && <div className="pagebreak" />}
        <h2 className="part">{p.title}</h2>
        <Slips list={p.list.sort((a, b) => a.series.localeCompare(b.series) || a.number - b.number)} per={perPage} tournament={name} t={t} />
      </div>
    ));
    label = t(order === "reeks" ? "labelSlipsSeries" : "labelSlipsTable", { count: chosen.length });
  } else if (what === "groups") {
    body = inSeries.flatMap((s) => s.groups.map((g) => <GroupSheet key={g.id} s={s} g={g} tournament={name} t={t} />));
    label = t("labelGroups", { count: inSeries.reduce((n, s) => n + s.groups.length, 0) });
  } else if (what === "report") {
    const t0 = state.tournament;
    body = (
      <>
        <div className="report-head">
          <h1>{t("reportTitle", { name })}</h1>
          <p>{[t0.date_from, t0.date_to && t0.date_to !== t0.date_from ? t0.date_to : null].filter((d): d is string => !!d).map(day).join(" – ")}{t0.venue ? ` · ${t0.venue}` : ""}</p>
          {!seriesId && (
            <p className="sub">{t("reportSummary", { series: inSeries.length, players: inSeries.reduce((n, s) => n + s.players.filter((p) => !p.absent).length, 0), at: time(new Date().toISOString()) })}</p>
          )}
        </div>
        {inSeries.map((s, i) => (
          <div key={s.id}>
            {i > 0 && <div className="pagebreak" />}
            <SeriesReport s={s} photo={photoUrl(supabaseUrl, s.photo_path)} t={t} time={time} />
          </div>
        ))}
      </>
    );
    label = seriesId ? t("labelReportSeries", { series: inSeries[0]?.name ?? "" }) : t("labelReport");
  }

  const backHref = what === "report" || what === "groups" ? `/tournaments/${id}${seriesId ? `?tab=series&s=${seriesId}` : ""}` : `/tournaments/${id}/play`;

  return (
    <div className={`${WIDE} flex flex-col gap-3 print:static print:left-0 print:ml-0 print:w-full`}>
      <style>{CSS}</style>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={backHref} className="text-sm text-slate-500 hover:text-brand">← {t("back")}</Link>
        <button className="btn-primary" onClick={() => window.print()}>{t("print")}</button>
        {ready && slipsWanted && (
          <select value={perPage} onChange={(ev) => setPerPage(Number(ev.target.value))} aria-label={t("perPage")} className="input py-1 text-sm">
            {[4, 6, 8].map((n) => <option key={n} value={n}>{t("perA4", { n })}</option>)}
          </select>
        )}
        {ready && what === "slips" && (
          <>
            <select value={order} onChange={(ev) => setOrder(ev.target.value === "reeks" ? "reeks" : "tafel")} aria-label={t("order")} className="input py-1 text-sm">
              <option value="tafel">{t("perTable")}</option>
              <option value="reeks">{t("perSeries")}</option>
            </select>
            <select value={table} onChange={(ev) => setTable(ev.target.value)} aria-label={t("whichTable")} className="input py-1 text-sm">
              <option value="">{t("allTables")}</option>
              {tables.map((n) => <option key={n ?? "none"} value={n ?? "none"}>{n ? t("table", { n }) : t("noTable")}</option>)}
            </select>
          </>
        )}
        <span className="text-sm text-slate-600">{ready && label ? `${label}. ` : ""}{t("pdfHelp")}</span>
      </div>
      <div className="tp">
        <div className="paper">{!ready ? null : body && (!Array.isArray(body) || body.length) ? body : <p>{t("nothing")}</p>}</div>
      </div>
    </div>
  );
}

/**
 * Match sheets. On top the match number within the group (match 2 of group 3), at the bottom the
 * match number in the series (as in the VTTL export): that is the number to look up when entering the result.
 */
function Slips({ list, per, tournament, t }: { list: e.MatchView[]; per: number; tournament: string; t: T }) {
  return (
    <div className={`sheets per-${per}`}>
      {list.map((m) => {
        const sets = Array.from({ length: m.best_of }, (_, i) => m.sets[i]);
        const row = (p: e.PlayerView | null, side: 0 | 1) => (
          <tr>
            <td>
              <div className="name">{p?.name}</div>
              <div className="sub">{[p?.ranking, p?.club, p?.member_id].filter(Boolean).join(" · ")}</div>
              {m.handicap && <div className="sub"><b>{t("startsAt", { n: m.handicap[side] })}</b></div>}
            </td>
            {sets.map((s, i) => <td key={i} className="set">{s ? s[side] : ""}</td>)}
            <td className="set" />
          </tr>
        );
        return (
          <div key={m.id} className="slip">
            <div className="head">
              <div>
                <div>{tournament}</div>
                <div className="big">{m.series}</div>
                <div className="top">{m.group_match_no ? t("groupMatch", { stage: m.stage, n: m.group_match_no }) : m.stage}</div>
              </div>
              <div className="tafel">{t("tableShort")} {tableOf(m) ?? "___"}</div>
            </div>
            <table>
              <thead>
                <tr><th style={{ textAlign: "left" }}>{t("player")}</th>{sets.map((_, i) => <th key={i} className="set">{i + 1}</th>)}<th className="set">{t("sets")}</th></tr>
              </thead>
              <tbody>{row(m.player1, 0)}{row(m.player2, 1)}</tbody>
            </table>
            <div className="ump">{t("umpire")}: <b>{m.umpire?.name ?? ""}</b></div>
            <div className="sign"><div>{t("winner")}</div><div>{t("umpireSign")}</div></div>
            <div className="foot"><span>{t("toWin", { n: Math.ceil(m.best_of / 2) })}</span><span className="nr">{t("matchNo", { number: m.number })}</span></div>
          </div>
        );
      })}
    </div>
  );
}

type SeriesView = ReturnType<typeof e.seriesView>;

function GroupSheet({ s, g, tournament, t }: { s: SeriesView; g: SeriesView["groups"][number]; tournament: string; t: T }) {
  const members = g.standings.map((r) => r.player).sort((a, b) => a.position - b.position);
  const done = g.matches.every((m) => m.status === "done");
  const stand = new Map(g.standings.map((r) => [r.player.id, r]));
  const res = (a: string, b: string) => {
    const m = g.matches.find((x) => (x.player1_id === a && x.player2_id === b) || (x.player1_id === b && x.player2_id === a));
    if (!m || m.status !== "done") return "";
    if (m.walkover) return m.winner_id === a ? "wo" : "ff";
    const [w1, w2] = setsWon(m).split("-");
    return m.player1_id === a ? `${w1}-${w2}` : `${w2}-${w1}`;
  };
  return (
    <div className="group">
      <h2><span>{s.name} · {t("group", { n: g.number })}{g.table_no ? ` · ${t("table", { n: g.table_no })}` : ""}</span><span className="sub">{tournament}</span></h2>
      <table>
        <thead>
          <tr><th>{t("nr")}</th><th style={{ textAlign: "left" }}>{t("player")}</th>{members.map((_, i) => <th key={i}>{i + 1}</th>)}<th>{t("points")}</th><th>{t("sets")}</th><th>{t("place")}</th></tr>
        </thead>
        <tbody>
          {members.map((p, i) => {
            const r = stand.get(p.id);
            return (
              <tr key={p.id}>
                <td className="c">{i + 1}</td>
                <td><div className="name">{p.name}</div><div className="sub">{[p.ranking, p.club].filter(Boolean).join(" · ")}</div></td>
                {members.map((o, j) => (i === j ? <td key={o.id} className="c x" /> : <td key={o.id} className="c">{res(p.id, o.id)}</td>))}
                <td className="c">{done ? r?.matchPoints : ""}</td>
                <td className="c">{done ? `${r?.gamesWon}-${r?.gamesLost}` : ""}</td>
                <td className="c">{done ? r?.rank : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <table className="order">
        <thead>
          <tr><th>{t("matchShort")}</th><th style={{ textAlign: "left" }}>{t("orderOfPlay")}</th><th style={{ textAlign: "left" }}>{t("umpire")}</th>{Array.from({ length: s.best_of }, (_, i) => <th key={i}>{t("setN", { n: i + 1 })}</th>)}<th>{t("result")}</th></tr>
        </thead>
        <tbody>
          {g.matches.map((m) => (
            <tr key={m.id}>
              <td className="c">{m.group_match_no}<div className="sub">{t("nrN", { n: m.number })}</div></td>
              <td>{members.findIndex((p) => p.id === m.player1_id) + 1}-{members.findIndex((p) => p.id === m.player2_id) + 1}&nbsp; {m.player1?.name} - {m.player2?.name}{m.handicap && <div className="sub">{t("handicap", { a: m.handicap[0], b: m.handicap[1] })}</div>}</td>
              <td className="sub">{m.umpire?.name ?? ""}</td>
              {Array.from({ length: s.best_of }, (_, i) => <td key={i} className="c">{m.sets[i] ? m.sets[i].join("-") : ""}</td>)}
              <td className="c">{m.status === "done" ? (m.walkover ? t("walkover") : setsWon(m)) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Report of one series: podium with photo, numbers, forfeits and absentees with their reason, groups and knockout. */
function SeriesReport({ s, photo, t, time }: { s: SeriesView; photo: string | null; t: T; time: (iso: string) => string }) {
  const all = [...s.groups.flatMap((g) => g.matches), ...s.knockout].filter((m) => m.walkover !== 2);
  const played = all.filter((m) => m.status === "done");
  const forfeits = played.filter((m) => m.walkover === 1);
  const absent = s.players.filter((p) => p.absent);
  const ko = s.knockout.filter((m) => m.walkover !== 2 && m.status === "done")
    .sort((a, b) => (b.round === 1 ? 3 : b.round!) - (a.round === 1 ? 3 : a.round!) || a.position! - b.position!);
  return (
    <div className="report">
      <h2>{s.name}</h2>
      <p className="sub">
        {t("reportNumbers", { players: s.players.length - absent.length, absent: absent.length, played: played.length, total: all.length })}
        {" · "}{s.closed_at ? t("closedAt", { at: time(s.closed_at) }) : <b>{t("notClosed")}</b>}
      </p>
      {s.podium.length ? (
        <div className="podium">
          <table className="list">
            <tbody>
              {s.podium.map((r, i) => <tr key={i}><td className="c">{t("placeN", { n: r.place })}</td><td><b>{r.player?.name}</b></td><td>{r.player?.club}</td></tr>)}
            </tbody>
          </table>
          {/* eslint-disable-next-line @next/next/no-img-element -- printed as is, from the public bucket */}
          {photo && <img src={photo} alt={t("podiumPhoto")} />}
        </div>
      ) : (
        <p>{t("noPodium")}</p>
      )}
      {(forfeits.length > 0 || absent.length > 0) && (
        <>
          <h3>{t("forfeits")}</h3>
          <table className="list">
            <tbody>
              {forfeits.map((m) => (
                <tr key={m.id}>
                  <td>{loserOf(m)?.name}</td>
                  <td>{t("forfeitIn", { stage: m.stage, number: m.number, name: winnerOf(m)?.name ?? "" })}</td>
                  <td>{m.wo_reason ?? t("noReason")}</td>
                </tr>
              ))}
              {absent.map((p) => <tr key={p.id}><td>{p.name}</td><td>{t("absent")}</td><td>{p.absent_reason ?? t("noReason")}</td></tr>)}
            </tbody>
          </table>
        </>
      )}
      {s.groups.length > 0 && (
        <>
          <h3>{t("groups")}</h3>
          <div className="mini-groups">
            {s.groups.map((g) => (
              <table key={g.id} className="list">
                <tbody>
                  <tr><th colSpan={3}>{t("group", { n: g.number })}</th></tr>
                  {g.standings.map((r) => <tr key={r.player_id}><td className="c">{r.rank}</td><td>{r.player.name}{r.withdrawn ? ` (${t("struck")})` : ""}</td><td className="c">{r.won}-{r.lost}</td></tr>)}
                </tbody>
              </table>
            ))}
          </div>
        </>
      )}
      {ko.length > 0 && (
        <>
          <h3>{t("knockout")}</h3>
          <table className="list">
            <tbody>
              {ko.map((m) => (
                <tr key={m.id}><td>{m.stage}</td><td><b>{winnerOf(m)?.name}</b> - {loserOf(m)?.name}</td><td>{m.walkover === 1 ? t("walkover") : `${setsWon(m)} (${setsText(m)})`}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
