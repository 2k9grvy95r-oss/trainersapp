import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import QRCode from "qrcode";
import { siteUrl } from "@/lib/site";
import { requireUser } from "@/lib/supabase/server";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { loadState } from "@/lib/tournament/server.ts";
import { FORFEIT_REASONS, search, seriesView, tournamentView, type State } from "@/lib/tournament/engine.ts";
import { supabaseEnv } from "@/lib/env";
import { PhotoUpload } from "./photo-upload";
import { TournamentBracket } from "@/components/tournament-bracket";
import { TournamentFlash, WIDE } from "../flash";
import { deleteTournament, tournamentAction } from "../actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Beheer of one tournament: settings, series, players, draw, groups and their tables.
export default async function TournamentPage({ params, searchParams }: PageProps<"/tournaments/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const path = `/tournaments/${id}`;
  const tab = await pickTab(sp, path, ["settings", "series"]);
  const t = await getTranslations("tournaments");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const state = await loadState(supabase, id);
  if (!state) notFound();
  const tv = tournamentView(state);
  const openSeries = one(sp.s) && state.series.some((x) => x.id === one(sp.s)) ? one(sp.s)! : null;
  const back = openSeries ? `${path}?tab=series&s=${openSeries}` : tab ? `${path}?tab=${tab}` : path;
  const hidden = (
    <>
      <input type="hidden" name="tournament_id" value={id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  const liveUrl = `${await siteUrl()}/t/${tv.public_token}`;
  const date = (d: string | null) => (d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "long" }) : null);

  return (
    <div className={`${WIDE} flex flex-col gap-4`}>
      <div>
        <Link href="/tournaments" className="text-sm text-slate-500 hover:text-brand">← {t("title")}</Link>
        <h1 className="page-title">{tv.name}</h1>
        <p className="text-sm text-slate-600">{[date(tv.date_from), tv.venue].filter(Boolean).join(" · ")}</p>
      </div>
      {tab && <TabBack href={path} label={t("overview")} tab={tab} />}
      <TournamentFlash sp={sp} />
      <SearchBox state={state} q={one(sp.q) ?? ""} keep={{ tab: tab ?? undefined, s: openSeries ?? undefined }} path={path} />

      {!tab && (
        <Tiles
          items={[
            { href: `${path}/play`, title: t("playTile"), sub: t("playSub"), icon: "trophy", tone: "amber" },
            { href: `${path}?tab=series`, title: t("series"), sub: t("seriesCount", { count: tv.series.length }), icon: "list", tone: "teal" },
            { href: `${path}?tab=settings`, title: t("settings"), sub: t("tablesCount", { count: tv.tables }), icon: "gear", tone: "slate" },
          ]}
        />
      )}

      {!tab && (
        <section className="card flex flex-wrap items-center gap-4">
          <div
            className="h-36 w-36 shrink-0 [&>svg]:h-full [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: await QRCode.toString(liveUrl, { type: "svg", margin: 1, width: 160 }) }}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <h2>{t("liveTitle")}</h2>
            <p className="text-sm text-slate-600">{t("liveHelp")}</p>
            <a href={liveUrl} target="_blank" rel="noreferrer" className="break-all text-sm font-semibold text-brand hover:underline">{liveUrl}</a>
            <p className="text-xs text-slate-500">{t("livePublished", { count: tv.series.filter((x) => x.published).length, total: tv.series.length })}</p>
          </div>
        </section>
      )}

      {!tab && (
        <section className="card flex flex-col gap-2">
          <h2>{t("printTitle")}</h2>
          <p className="text-sm text-slate-600">{t("printHelp")}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`${path}/print?what=slips`} className="btn-secondary">{t("printSlips")}</Link>
            <Link href={`${path}/print?what=groups`} className="btn-secondary">{t("printGroups")}</Link>
            <Link href={`${path}/print?what=report`} className="btn-secondary">{t("printReport")}</Link>
          </div>
        </section>
      )}

      {tab === "settings" && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <section className="card flex flex-col gap-3">
            <h2>{t("settings")}</h2>
            <form action={tournamentAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="op" value="settings" />
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">{t("name")}<input name="name" defaultValue={tv.name} className="input" required /></label>
                <label className="flex flex-col gap-1 text-sm">{t("venue")}<input name="venue" defaultValue={tv.venue ?? ""} className="input" /></label>
                <label className="flex flex-col gap-1 text-sm">{t("tables")}<input name="tables" type="number" min={1} max={200} defaultValue={tv.tables} className="input" /></label>
                <label className="flex flex-col gap-1 text-sm">{t("rest")}<input name="rest_minutes" type="number" min={0} max={60} defaultValue={tv.rest_minutes} className="input" /></label>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="auto_tables" defaultChecked={tv.auto_tables} />{t("autoTables")}</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="third_place" defaultChecked={tv.third_place} />{t("thirdPlace")}</label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="notify_players" defaultChecked={tv.notify_players} className="mt-1" />
                <span>{t("notifyPlayers")}<span className="block text-xs text-slate-500">{t("notifyPlayersHelp")}</span></span>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t("officials")}
                <textarea name="officials" rows={3} defaultValue={tv.officials.join("\n")} className="input" />
                <span className="text-xs text-slate-500">{t("officialsHelp")}</span>
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  {t("printPerPage")}
                  <select name="print_per_page" defaultValue={tv.print_per_page} className="input">
                    {[4, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  {t("printOrder")}
                  <select name="print_order" defaultValue={tv.print_order} className="input">
                    <option value="tafel">{t("perTable")}</option>
                    <option value="reeks">{t("perSeries")}</option>
                  </select>
                </label>
              </div>
              <button className="btn-primary self-start">{t("save")}</button>
            </form>
          </section>
          <div className="flex flex-col gap-4">
          {tv.tabt_id && (
            <section className="card flex flex-col gap-2">
              <h2>{t("reimport")}</h2>
              <p className="text-sm text-slate-600">{t("reimportHelp")}</p>
              {tv.imported_at && <p className="text-xs text-slate-500">{t("importedAt", { at: format.dateTime(new Date(tv.imported_at), { dateStyle: "short", timeStyle: "short" }) })}</p>}
              <form action={tournamentAction}>
                {hidden}
                <input type="hidden" name="op" value="reimport" />
                <input type="hidden" name="tabt_id" value={tv.tabt_id} />
                <button className="btn-secondary">{t("reimportButton")}</button>
              </form>
            </section>
          )}
          <section className="card flex flex-col gap-2 border-red-200">
            <h2 className="text-red-800">{t("delete")}</h2>
            <form action={deleteTournament} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="tournament_id" value={id} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" required />{t("deleteSure")}</label>
              <button className="rounded-xl bg-red-700 px-4 py-2 font-semibold text-white">{t("delete")}</button>
            </form>
          </section>
          </div>
        </div>
      )}

      {tab === "series" && !openSeries && (
        <section className="card flex flex-col gap-3">
          <h2>{t("series")}</h2>
          {tv.series.length ? (
            <ul className="flex flex-col divide-y divide-slate-100">
              {tv.series.map((s) => (
                <li key={s.id}>
                  <Link href={`${path}?tab=series&s=${s.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:text-brand">
                    <span className="font-medium">{s.name}</span>
                    <span className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
                      {t("playersCount", { count: s.players - s.absent })} · {t(`stage.${s.stage}`)}
                      {s.matches > 0 && ` · ${s.done}/${s.matches}`}
                      {s.published && <span className="rounded-full bg-emerald-100 px-2 text-xs font-semibold text-emerald-800">{t("published")}</span>}
                      {s.closed_at && <span className="rounded-full bg-slate-200 px-2 text-xs font-semibold text-slate-700">{t("closed")}</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("noSeries")}</p>
          )}
          <form action={tournamentAction} className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {hidden}
            <input type="hidden" name="op" value="addSeries" />
            <input name="name" required placeholder={t("seriesName")} aria-label={t("seriesName")} className="input flex-1" />
            <select name="gender" aria-label={t("gender")} className="input" defaultValue="H">
              <option value="H">{t("men")}</option>
              <option value="D">{t("women")}</option>
            </select>
            <button className="btn-secondary">{t("addSeries")}</button>
          </form>
        </section>
      )}

      {tab === "series" && openSeries && <SeriesPanel state={state} seriesId={openSeries} hidden={hidden} path={path} back={back} />}
    </div>
  );
}

async function SeriesPanel({ state, seriesId, hidden, path, back }: { state: State; seriesId: string; hidden: ReactNode; path: string; back: string }) {
  const t = await getTranslations("tournaments");
  const tb = await getTranslations("tournaments.bracket");
  const s = seriesView(state, seriesId);
  const tables = state.tournament.tables;
  const drawn = s.stage !== "registration";
  const present = s.players.filter((p) => !p.absent);
  const { url, key } = supabaseEnv();
  const forfeits = [...s.groups.flatMap((g) => g.matches), ...s.knockout].filter((m) => m.walkover === 1);
  const absent = s.players.filter((p) => p.absent);
  // The draw can be undone as long as no match was played or called (byes do not count).
  const started = [...s.groups.flatMap((g) => g.matches), ...s.knockout].some((m) => m.status === "playing" || (m.status === "done" && m.walkover !== 2));
  const local = (iso: string | null) => {
    if (!iso) return "";
    const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
    return p.replace(" ", "T");
  };
  const op = (name: string) => (
    <>
      {hidden}
      <input type="hidden" name="op" value={name} />
      <input type="hidden" name="series_id" value={seriesId} />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`${path}?tab=series`} className="text-sm text-slate-500 hover:text-brand">← {t("series")}</Link>
          <h2 className="text-xl font-bold">{s.name}</h2>
          <p className="text-sm text-slate-600">{t(`stage.${s.stage}`)} · {t("playersCount", { count: present.length })}{s.progress.total > 0 && ` · ${t("progress", { done: s.progress.done, total: s.progress.total })}`}</p>
        </div>
        <form action={tournamentAction} className="flex items-center gap-2">
          {op("publish")}
          <input type="hidden" name="published" value={s.published ? "0" : "1"} />
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.published ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
            {s.published ? t("published") : t("notPublished")}
          </span>
          <button className="btn-secondary px-3 py-1 text-sm">{s.published ? t("unpublish") : t("publish")}</button>
        </form>
      </div>
      <p className="-mt-2 text-xs text-slate-500">{t("publishHelp")}</p>
      <div className="grid items-start gap-4 lg:grid-cols-[24rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">

      <details className="card flex flex-col gap-3" open={!drawn}>
        <summary className="cursor-pointer font-bold">{t("seriesSettings")}</summary>
        <form action={tournamentAction} className="mt-3 flex flex-col gap-3">
          {op("series")}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">{t("seriesName")}<input name="name" defaultValue={s.name} className="input" required /></label>
            <label className="flex flex-col gap-1 text-sm">{t("startTime")}<input name="start_time" type="datetime-local" defaultValue={local(s.start_time)} className="input" /></label>
            <label className="flex flex-col gap-1 text-sm">
              {t("format")}
              <select name="format" defaultValue={s.format} className="input" disabled={drawn}>
                <option value="groups">{t("formatGroups")}</option>
                <option value="knockout">{t("formatKnockout")}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t("bestOf")}
              <select name="best_of" defaultValue={s.best_of} className="input" disabled={drawn}>
                {[3, 5, 7].map((n) => <option key={n} value={n}>{t("bestOfN", { n })}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">{t("groupSize")}<input name="group_size" type="number" min={2} max={8} defaultValue={s.group_size} className="input" disabled={drawn} /></label>
            <label className="flex flex-col gap-1 text-sm">{t("qualifiers")}<input name="qualifiers" type="number" min={0} max={4} defaultValue={s.qualifiers} className="input" disabled={drawn} /></label>
            <label className="flex flex-col gap-1 text-sm">{t("tableFrom")}<input name="table_from" type="number" min={1} max={tables} defaultValue={s.table_from ?? ""} className="input" /></label>
            <label className="flex flex-col gap-1 text-sm">{t("tableTo")}<input name="table_to" type="number" min={1} max={tables} defaultValue={s.table_to ?? ""} className="input" /></label>
            <label className="flex flex-col gap-1 text-sm">
              {t("umpires")}
              <select name="umpire_mode" defaultValue={s.umpire_mode} className="input">
                <option value="players">{t("umpirePlayers")}</option>
                <option value="officials">{t("umpireOfficials")}</option>
                <option value="none">{t("umpireNone")}</option>
              </select>
            </label>
          </div>
          {drawn && (
            <>
              <input type="hidden" name="format" value={s.format} />
              <input type="hidden" name="best_of" value={s.best_of} />
              <input type="hidden" name="group_size" value={s.group_size} />
              <input type="hidden" name="qualifiers" value={s.qualifiers} />
              <p className="text-xs text-slate-500">{t("lockedAfterDraw")}</p>
            </>
          )}
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      </details>

      <details className="card flex flex-col gap-3" open={!drawn}>
        <summary className="cursor-pointer font-bold">{t("players")} ({present.length})</summary>
        {s.players.length ? (
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {s.players.map((p) => (
              <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm ${p.absent ? "text-slate-400 line-through" : ""}`}>
                <span>
                  <span className="font-medium">{p.name}</span>
                  <span className="text-slate-500"> · {[p.ranking, p.club].filter(Boolean).join(" · ")}</span>
                </span>
                {!drawn && (
                  <span className="flex gap-2">
                    <form action={tournamentAction}>
                      {op("absent")}
                      <input type="hidden" name="entry_id" value={p.id} />
                      <input type="hidden" name="absent" value={p.absent ? "0" : "1"} />
                      <button className="btn-secondary px-2 py-0.5 text-xs no-underline">{p.absent ? t("present") : t("absent")}</button>
                    </form>
                    {p.added_by_hand && (
                      <form action={tournamentAction}>
                        {op("removePlayer")}
                        <input type="hidden" name="entry_id" value={p.id} />
                        <button className="btn-secondary px-2 py-0.5 text-xs">{t("remove")}</button>
                      </form>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noPlayers")}</p>
        )}
        {!drawn && (
          <form action={tournamentAction} className="grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-6">
            {op("addPlayer")}
            <input name="last_name" required placeholder={t("lastName")} aria-label={t("lastName")} className="input sm:col-span-2" />
            <input name="first_name" placeholder={t("firstName")} aria-label={t("firstName")} className="input sm:col-span-2" />
            <input name="ranking" placeholder={t("ranking")} aria-label={t("ranking")} className="input" />
            <input name="member_id" placeholder={t("memberId")} aria-label={t("memberId")} className="input" />
            <input name="club_name" placeholder={t("club")} aria-label={t("club")} className="input sm:col-span-4" />
            <button className="btn-secondary sm:col-span-2">{t("addPlayer")}</button>
          </form>
        )}
      </details>

      <section className="card flex flex-col gap-2">
        <h3 className="font-bold">{t("draw")}</h3>
        {!drawn ? (
          <div className="flex flex-wrap gap-2">
            <form action={tournamentAction}>
              {op("draw")}
              <button className="btn-primary">{t("drawButton")}</button>
            </form>
            <form action={tournamentAction}>
              {op("deleteSeries")}
              <button className="btn-secondary">{t("deleteSeries")}</button>
            </form>
          </div>
        ) : started ? (
          <p className="text-sm text-slate-600">{t("drawDone")}</p>
        ) : (
          <form action={tournamentAction}>
            {op("undoDraw")}
            <p className="mb-2 text-xs text-slate-500">{t("undoDrawHelp")}</p>
            <button className="btn-secondary">{t("undoDraw")}</button>
          </form>
        )}
      </section>

      {drawn && (
        <section className="card flex flex-col gap-2">
          <h3 className="font-bold">{t("printTitle")}</h3>
          <div className="flex flex-wrap gap-2">
            <Link href={`${path}/print?what=slips&s=${seriesId}`} className="btn-secondary px-3 py-1 text-sm">{t("printSlips")}</Link>
            {s.groups.length > 0 && <Link href={`${path}/print?what=groups&s=${seriesId}`} className="btn-secondary px-3 py-1 text-sm">{t("printGroups")}</Link>}
            <Link href={`${path}/print?what=report&s=${seriesId}`} className="btn-secondary px-3 py-1 text-sm">{t("printReportSeries")}</Link>
          </div>
        </section>
      )}

      {s.podium.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h3 className="font-bold">{t("podium")}</h3>
          <ol className="text-sm">
            {s.podium.map((r, i) => <li key={i}><b>{r.place}.</b> {r.player?.name} <span className="text-slate-500">{r.player?.club}</span></li>)}
          </ol>
          <PhotoUpload key={s.photo_path ?? "none"} url={url} anonKey={key} tournamentId={state.tournament.id} seriesId={seriesId} current={s.photo_path} back={back} />
        </section>
      )}

      {s.stage === "done" && (
        <section className="card flex flex-col gap-2">
          <h3 className="font-bold">{t("closeTitle")}</h3>
          {s.closed_at ? (
            <form action={tournamentAction} className="flex flex-col gap-2">
              {op("reopen")}
              <p className="text-sm text-slate-600">{t("closedHelp")}</p>
              <button className="btn-secondary self-start">{t("reopen")}</button>
            </form>
          ) : (
            <form action={tournamentAction} className="flex flex-col gap-2">
              {op("close")}
              <p className="text-sm text-slate-600">{forfeits.length || absent.length ? t("closeReasons") : t("closeHelp")}</p>
              <datalist id="forfeit-reasons">{FORFEIT_REASONS.map((r) => <option key={r} value={r} />)}</datalist>
              {forfeits.map((m) => (
                <label key={m.id} className="flex flex-col gap-1 text-sm">
                  <span>{t("forfeitOf", { name: (m.winner_id === m.player1_id ? m.player2 : m.player1)?.name ?? "", stage: m.stage, number: m.number })}</span>
                  <input name={`wo_${m.id}`} list="forfeit-reasons" defaultValue={m.wo_reason ?? ""} className="input py-1" />
                </label>
              ))}
              {absent.map((p) => (
                <label key={p.id} className="flex flex-col gap-1 text-sm">
                  <span>{t("absentOf", { name: p.name })}</span>
                  <input name={`ab_${p.id}`} list="forfeit-reasons" defaultValue={p.absent_reason ?? ""} className="input py-1" />
                </label>
              ))}
              <button className="btn-primary self-start">{t("closeButton")}</button>
            </form>
          )}
        </section>
      )}
        </div>
        <div className="flex flex-col gap-4">

      {s.groups.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="card flex flex-wrap items-end gap-2">
            <form action={tournamentAction} className="flex flex-wrap items-end gap-2">
              {op("groupTables")}
              <label className="flex flex-col gap-1 text-sm">
                {t("groupTablesFrom")}
                <input name="from" type="number" min={1} max={tables} defaultValue={s.table_from ?? 1} className="input w-24" />
              </label>
              <button className="btn-secondary">{t("groupTables")}</button>
            </form>
            <form action={tournamentAction}>
              {op("clearGroupTables")}
              <button className="btn-secondary">{t("clearGroupTables")}</button>
            </form>
            <p className="w-full text-xs text-slate-500">{t("groupTablesHelp")}</p>
          </div>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {s.groups.map((g) => {
              const started = g.matches.some((m) => m.status === "playing" || m.status === "done");
              return (
                <div key={g.id} className="card flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold">{t("group", { n: g.number })}</h4>
                    <form action={tournamentAction} className="flex items-center gap-1 text-sm">
                      {op("groupTable")}
                      <input type="hidden" name="group_id" value={g.id} />
                      <select name="table" defaultValue={g.table_no ?? ""} aria-label={t("table")} className="input py-1 text-sm">
                        <option value="">{t("noTable")}</option>
                        {Array.from({ length: tables }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{t("tableN", { n })}</option>)}
                      </select>
                      <button className="btn-secondary px-2 py-1 text-xs">{t("ok")}</button>
                    </form>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-slate-500">
                      <tr><th className="w-6">#</th><th>{t("player")}</th><th className="text-right">{t("won")}</th><th className="text-right">{t("sets")}</th></tr>
                    </thead>
                    <tbody>
                      {g.standings.map((r) => (
                        <tr key={r.player_id} className="border-t border-slate-100">
                          <td>{r.rank}</td>
                          <td>
                            <div className="font-medium">{r.player.name}</div>
                            <div className="text-xs text-slate-500">{[r.player.ranking, r.player.club].filter(Boolean).join(" · ")}</div>
                            {s.stage === "groups" && !started && (
                              <form action={tournamentAction} className="mt-1 flex gap-1">
                                {op("move")}
                                <input type="hidden" name="entry_id" value={r.player_id} />
                                <select name="target" defaultValue="" aria-label={t("moveTo")} className="input py-0.5 text-xs">
                                  <option value="">{t("moveTo")}</option>
                                  {s.groups.filter((o) => o.id !== g.id).map((o) => (
                                    <optgroup key={o.id} label={t("group", { n: o.number })}>
                                      <option value={`g:${o.id}`}>{t("moveToGroup", { n: o.number })}</option>
                                      {o.standings.map((x) => <option key={x.player_id} value={`p:${x.player_id}`}>{t("swapWith", { name: x.player.name })}</option>)}
                                    </optgroup>
                                  ))}
                                </select>
                                <button className="btn-secondary px-2 py-0.5 text-xs">{t("ok")}</button>
                              </form>
                            )}
                          </td>
                          <td className="text-right">{r.won}</td>
                          <td className="text-right">{r.gamesWon}-{r.gamesLost}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {s.knockout.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h3 className="font-bold">{t("knockout")}</h3>
          <TournamentBracket matches={s.knockout} labels={{
            winner: tb("winner"), toPlay: tb("toPlay"), bye: tb("bye"), walkover: tb("walkover"), swipe: tb("swipe"),
            winnerOf: (n) => tb("winnerOf", { n }), playing: (n) => tb("playing", { n }),
          }} />
        </section>
      )}
        </div>
      </div>
    </div>
  );
}

/** What an umpire does for a match: umpiring now at a table, or next. */
function umpireDuty(m: { number: number; status: string; table_no: number | null }, t: (k: string, v?: Record<string, string | number>) => string) {
  return m.status === "playing" ? t("umpireAtTable", { n: m.table_no ?? 0, number: m.number }) : t("umpireOf", { number: m.number });
}

/**
 * Search a player or an umpire (in which series, group, at which table) or a match number. On every tournament screen;
 * a new screen gets it too. Sent as ?q= so it also works on the server-rendered Beheer pages.
 */
async function SearchBox({ state, q, keep, path }: { state: State; q: string; keep: Record<string, string | undefined>; path: string }) {
  const t = await getTranslations("tournaments.play");
  const found = q.trim() ? search(state, q) : null;
  const clear = `${path}?${new URLSearchParams(Object.entries(keep).filter((x): x is [string, string] => !!x[1])).toString()}`;
  return (
    <div className="flex flex-col gap-2">
      <form method="get" action={path} className="flex gap-2">
        {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <input name="q" type="search" defaultValue={q} placeholder={t("search")} aria-label={t("search")} className="input flex-1 py-1.5 text-sm sm:max-w-sm" />
        <button className="btn-secondary px-3 py-1 text-sm">{t("searchButton")}</button>
      </form>
      {found && (
        <section className="card flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2>{t("searchResults")}</h2>
            <Link href={clear} className="text-sm text-slate-500 hover:text-brand">✕</Link>
          </div>
          {found.matches.map((m) => (
            <div key={m.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
              <span><b>{m.player1?.name ?? "…"} – {m.player2?.name ?? "…"}</b> · {m.series} · {m.stage} · {t("matchNo", { number: m.number })}</span>
              <span className="text-slate-600">
                {m.status === "done" ? (m.walkover === 1 ? t("walkover") : m.sets.map((x) => x.join("-")).join(" ")) : m.status === "playing" ? t("table", { n: m.table_no ?? 0 }) : ""}
                {m.umpire && <span className="block text-xs text-slate-500">{t("umpire", { name: m.umpire.name })}</span>}
              </span>
            </div>
          ))}
          {found.players.map((p) => (
            <div key={p.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
              <Link href={`${path}?tab=series&s=${p.series_id}`} className="hover:text-brand">
                <b>{p.name}</b> · {p.series}{p.group && ` · ${t("group", { n: p.group.number })}`}{p.group?.table_no ? ` · ${t("table", { n: p.group.table_no })}` : ""}
              </Link>
              <span className="text-slate-600">
                {p.playing ? t("nowAtTable", { n: p.playing.table_no ?? 0 }) : p.next.length ? t("nextMatch", { number: p.next[0].number }) : ""}
                {p.umpire[0] && <span className="block text-xs">{umpireDuty(p.umpire[0], t)}</span>}
              </span>
            </div>
          ))}
          {found.umpires.map((u) => (
            <div key={u.name} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
              <span><b>{u.name}</b> · {t("official")}</span>
              <span className="text-slate-600">{u.umpire.slice(0, 3).map((m) => <span key={m.id} className="block text-xs">{umpireDuty(m, t)} · {m.series}</span>)}</span>
            </div>
          ))}
          {!found.matches.length && !found.players.length && !found.umpires.length && <p className="text-sm text-slate-600">{t("nothingFound")}</p>}
        </section>
      )}
    </div>
  );
}
