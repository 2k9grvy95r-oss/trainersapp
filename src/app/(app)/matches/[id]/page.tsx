import Link from "next/link";
import { StarInput } from "@/components/star-input";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { RouteLink } from "@/components/route-link";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { InternalNoteField } from "@/components/visibility-ticks";
import { MatchQuickScore } from "@/components/match-quick-score";
import { AvailabilityList } from "@/components/availability-card";
import { EVENT_KINDS, MATCH_ASPECTS } from "@/lib/matches";
import { addMatch, deleteEvent, saveEventReview, saveFinalResult, setEventPlayers, updateEvent } from "../actions";
import { OpponentPicker } from "@/components/opponent-picker";
import { EventExtraFields } from "@/components/event-extra-fields";
import { countryName, countryOptions, flag } from "@/lib/countries";
import { pickerTexts } from "@/lib/opponent-texts";

type Player = { id: string; first_name: string; last_name: string; ranking: string | null };
type Review = {
  player_id: string;
  coach_id: string;
  technique: number | null;
  tactics: number | null;
  physical: number | null;
  mental: number | null;
  behaviour: number | null;
  went_well: string | null;
  work_points: string | null;
  report: string | null;
  show_player: boolean;
  show_parents: boolean;
  profile: { full_name: string | null } | null;
};

function Stars({ name, value }: { name: string; value?: number | null }) {
  return <StarInput name={name} value={value} />;
}

// One interclub or tournament day: selection, matches and links to the coach rating.
export default async function EventPage({ params, searchParams }: PageProps<"/matches/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const msg = sp.msg;
  const tab = await pickTab(sp, `/matches/${id}`, ["games", "reviews", "players", "availability", "edit"]);
  const t = await getTranslations("matches");
  const ttg = await getTranslations("together");
  const tt = await getTranslations("trainings");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const { data: event } = await supabase
    .from("event")
    .select("id, club_id, kind, name, date, location, country, level, age_category, tabt_unique_id, home_team, away_team, score, week_name, division, start_time, synced_at, club(name)")
    .eq("id", id)
    .maybeSingle();
  if (!event) notFound();
  const fromTabt = !!event.tabt_unique_id;
  // TabT tournaments: games come from TabT, the coach still gives the overall review per player.
  const reviewable = !fromTabt || event.kind === "tournament";
  const [{ data: mayReview }, { data: mayEdit }, { data: selected }, { data: matches }, { data: reviewRows }] = await Promise.all([
    reviewable ? supabase.rpc("can_review_event", { p_event: id }) : Promise.resolve({ data: false }),
    supabase.rpc("can_edit_event", { p_event: id }),
    supabase.from("event_player").select("final_result, player(id, first_name, last_name, ranking)").eq("event_id", id),
    supabase
      .from("match")
      .select("id, player_id, opponent_name, opponent_ranking, sets, set_score, serie, won, opponent(country), match_rating(stars, aspect, coach_id)")
      .eq("event_id", id)
      .order("tabt_position", { nullsFirst: false })
      .order("created_at"),
    !reviewable
      ? Promise.resolve({ data: [] })
      : supabase
          .from("event_review")
          .select("player_id, coach_id, technique, tactics, physical, mental, behaviour, went_well, work_points, report, show_player, show_parents, profile(full_name)")
          .eq("event_id", id),
  ]);
  const { data: mayPrepare } = event.kind === "interclub" ? await supabase.rpc("can_prepare_event", { p_event: id }) : { data: false };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const upcoming = event.date >= today;
  const canEdit = !!mayEdit && !fromTabt;
  const canReview = !!mayReview;
  const reviews = (reviewRows ?? []) as unknown as Review[];
  const { data: staffNotes } = canReview
    ? await supabase.from("staff_note").select("player_id, text").eq("event_id", id).eq("created_by", user!.id)
    : { data: [] };
  const myNotes = new Map((staffNotes ?? []).map((n) => [n.player_id as string, n.text as string]));
  const chosen = (selected ?? [])
    .map((r) => r.player as unknown as Player | null)
    .filter((p): p is Player => !!p)
    .sort((a, b) => a.last_name.localeCompare(b.last_name));
  const chosenIds = new Set(chosen.map((p) => p.id));
  const finalResult = new Map((selected ?? []).map((r) => [(r.player as unknown as Player | null)?.id, r.final_result as string | null]));
  const locale = await getLocale();
  const tp = await getTranslations("opponents");
  const { data: clubPlayers } = canEdit
    ? await supabase.from("player").select("id, first_name, last_name, ranking").eq("club_id", event.club_id).order("last_name").order("first_name")
    : { data: [] };
  const club = event.club as unknown as { name: string } | null;
  const hidden = <input type="hidden" name="event_id" value={id} />;
  const label = "flex flex-col gap-1 text-sm font-medium";
  // Which matches may this user rate (coach, or a trainer of the player for TabT interclub)?
  const rateable = new Set(
    (
      await Promise.all(
        (matches ?? []).map(async (m) => ((await supabase.rpc("can_comment_match", { p_match: m.id })).data ? m.id : null)),
      )
    ).filter((x): x is string => !!x),
  );
  const te = await getTranslations("evaluate");
  const byPlayer = new Map<string, NonNullable<typeof matches>>();
  for (const m of matches ?? []) byPlayer.set(m.player_id, [...(byPlayer.get(m.player_id) ?? []), m]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/matches" className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="page-title">{event.name}</h1>
<span className="flex flex-wrap gap-2">
            {mayPrepare && (
              <Link href={`/matches/${id}/prepare`} className="btn-primary">
                {t("prepare")}
              </Link>
            )}
            <Link href={`/matches/${id}/report`} className="btn-secondary">
              {t("matchReport")}
            </Link>
          </span>
        </div>
        <p className="text-slate-600">
          {t(`kind.${event.kind}`)} · {format.dateTime(new Date(event.date), { dateStyle: "full" })}
          {event.start_time ? ` · ${String(event.start_time).slice(0, 5)}` : ""}
          {event.location ? ` · ${event.location}` : ""} · {club?.name} <RouteLink to={event.location} />
        </p>
        {(event.country || event.level || event.age_category) && (
          <p className="mt-1 flex flex-wrap gap-2 text-sm">
            {event.country && <span className="chip">{flag(event.country)} {countryName(event.country, locale)}</span>}
            {event.level && <span className="chip">{t(`level.${event.level}`)}</span>}
            {event.age_category && <span className="chip">{event.age_category}</span>}
          </p>
        )}
        {fromTabt && (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {event.score && <span className="rounded bg-slate-900 px-2 py-0.5 font-bold text-white">{event.score}</span>}
            {event.division && <span>{event.division}</span>}
            {event.week_name && <span>· {t("week", { week: event.week_name })}</span>}
            <span className="rounded bg-slate-100 px-1 text-xs">{t("fromTabt")}</span>
          </p>
        )}
        {fromTabt && <p className="mt-1 text-xs text-slate-500">{t("tabtHelp")}</p>}
      </div>
      {tab && <TabBack href={`/matches/${id}`} label={t("overview")} tab={tab} />}
      <Flash msg={msg} />

      {!tab && (
        <Tiles
          items={[
            { href: `/matches/${id}?tab=games`, title: t("gamesTile"), sub: t("gamesSub", { count: matches?.length ?? 0 }), icon: "list", tone: "teal" },
            event.date === today && { href: `/live/${id}`, title: t("liveTile"), sub: t("liveSub"), icon: "eye", tone: "rose" },
            mayPrepare && upcoming && { href: `/matches/${id}?tab=availability`, title: t("availabilityTile"), icon: "groups", tone: "amber" },
            mayPrepare && { href: `/matches/${id}/prepare`, title: t("prepare"), sub: t("prepareSub"), icon: "target", tone: "teal" },
            reviewable && canReview && chosen.length > 0 && { href: `/matches/${id}?tab=reviews`, title: t("reviewsTile"), sub: t("reviewsSub", { done: reviews.filter((r) => r.coach_id === user!.id).length, total: chosen.length }), icon: "star", tone: "amber" },
            canEdit && { href: `/matches/${id}?tab=players`, title: t("selection"), sub: t("playersCount", { count: chosen.length }), icon: "groups", tone: "violet" },
            event.date >= today && { href: `/rides/event/${id}`, title: ttg("rides"), icon: "groups", tone: "blue" },
            { href: `/matches/${id}/report`, title: t("reportTile"), icon: "print", tone: "slate" },
            canEdit && { href: `/matches/${id}?tab=edit`, title: t("editEvent"), icon: "gear", tone: "slate" },
          ]}
        />
      )}

      {tab === "availability" && mayPrepare && upcoming && <AvailabilityList supabase={supabase} eventId={id} />}

      {tab === "games" && (
      <section id="matches" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("matchesTitle")}</h2>
        {!chosen.length && <p className="text-sm text-slate-600">{fromTabt ? t("noTabtDetails") : t("noPlayers")}</p>}
        <ul className="flex flex-col gap-3">
          {chosen.map((p) => {
            const ms = byPlayer.get(p.id) ?? [];
            const won = ms.filter((m) => m.won).length;
            return (
              <li key={p.id} className="flex flex-col gap-1">
                <span className="font-medium">
                  {p.first_name} {p.last_name}
                  {p.ranking ? <span className="ml-1 text-xs text-slate-500">{p.ranking}</span> : null}
                  {ms.length > 0 && <span className="ml-2 text-sm text-slate-600">{t("record", { won, lost: ms.length - won })}</span>}
                  {finalResult.get(p.id) && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">🏆 {finalResult.get(p.id)}</span>}
                </span>
                <ul className="flex flex-col gap-2 text-sm">
                  {ms.map((m) => {
                    const stars = (m.match_rating ?? []) as { stars: number; aspect: string; coach_id: string }[];
                    const avg = stars.length ? stars.reduce((s, r) => s + r.stars, 0) / stars.length : null;
                    const mine = stars.find((r) => r.aspect === "overall" && r.coach_id === user!.id)?.stars ?? null;
                    return (
                      <li key={m.id} className="flex flex-col gap-1.5 rounded-2xl border border-slate-100 p-2">
                        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <span>
                            {m.won == null ? "·" : m.won ? "✅" : "❌"} {t("vs")} {(m.opponent as unknown as { country: string } | null)?.country ? `${flag((m.opponent as unknown as { country: string }).country)} ` : ""}
                            {m.opponent_name || t("unknownOpponent")}
                            {m.opponent_ranking ? ` (${m.opponent_ranking})` : ""}
                            {m.sets?.length ? <span className="ml-1 text-slate-500">{m.sets.join(" ")}</span> : m.set_score ? <span className="ml-1 text-slate-500">{m.set_score}</span> : null}
                            {m.serie ? <span className="ml-1 text-xs text-slate-400">{m.serie}</span> : null}
                            {avg != null && <span className="ml-1 text-amber-600">★ {avg.toFixed(1)}</span>}
                          </span>
                          <Link href={`/matches/${id}/m/${m.id}`} className="text-sm font-semibold text-brand hover:underline">
                            {rateable.has(m.id) ? t("details") : t("open")} →
                          </Link>
                        </span>
                        {rateable.has(m.id) && (
                          <MatchQuickScore matchId={m.id} value={mine} label={t("overallScore")} savedText={te("savedAuto")} errorText={te("saveError")} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
        {canEdit && chosen.length > 0 && (
          <form action={addMatch} className="grid gap-2 border-t border-slate-100 pt-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <h3 className="text-sm font-semibold sm:col-span-2">{t("addMatch")}</h3>
            <label className={label}>
              {t("player")}
              <select name="player_id" required className="input">
                {chosen.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.first_name} {p.last_name}
                  </option>
                ))}
              </select>
            </label>
            <OpponentPicker texts={pickerTexts(t, tp)} countries={countryOptions(locale)} />
            <label className={label}>
              {t("opponentRanking")}
              <input name="opponent_ranking" placeholder="C4" className="input" />
            </label>
            <label className={label}>
              {t("sets")}
              <input name="sets" placeholder="11-8 9-11 11-6 11-9" className="input" />
            </label>
            <label className={label}>
              {t("result")}
              <select name="result" defaultValue="" className="input">
                <option value="">{t("resultFromSets")}</option>
                <option value="won">{t("won")}</option>
                <option value="lost">{t("lost")}</option>
              </select>
            </label>
            <button className="btn-primary self-end">{t("addAndRate")}</button>
          </form>
        )}
      </section>
      )}

      {tab === "reviews" && reviewable && chosen.length > 0 && (
        <section id="reviews" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("reviewTitle")}</h2>
          <p className="text-xs text-slate-500">{t("reviewHelp")}</p>
          {chosen.map((p) => {
            const mine = reviews.find((r) => r.player_id === p.id && r.coach_id === user!.id);
            const others = reviews.filter((r) => r.player_id === p.id && (r.coach_id !== user!.id || !canReview));
            return (
              <div key={p.id} id={`review-${p.id}`} className="flex flex-col gap-2 border-t border-slate-100 pt-3">
                <h3 className="font-medium">
                  {p.first_name} {p.last_name}
                </h3>
                {others.map((r) => (
                  <div key={r.coach_id} className="rounded-lg bg-slate-50 p-2 text-sm">
                    <p className="flex flex-wrap gap-x-3">
                      {MATCH_ASPECTS.filter((a) => r[a]).map((a) => (
                        <span key={a}>
                          {t(`aspect.${a}`)} <span className="text-amber-600">{"★".repeat(r[a]!)}</span>
                        </span>
                      ))}
                    </p>
                    {r.went_well && <p>👍 {r.went_well}</p>}
                    {r.work_points && <p>🎯 {r.work_points}</p>}
                    {r.report && <p className="whitespace-pre-line text-slate-700">{r.report}</p>}
                    <p className="text-xs text-slate-500">— {r.profile?.full_name ?? t("coach")}</p>
                  </div>
                ))}
                {canReview && (
                  <form action={saveFinalResult} className="flex flex-wrap items-end gap-2">
                    {hidden}
                    <input type="hidden" name="player_id" value={p.id} />
                    <label className="flex flex-col gap-1 text-xs font-medium">
                      {t("finalResult")}
                      <input name="final_result" defaultValue={finalResult.get(p.id) ?? ""} placeholder={t("finalResultPlaceholder")} maxLength={60} className="input py-1 text-sm" />
                    </label>
                    <button className="btn-secondary py-1 text-sm">{tt("save")}</button>
                  </form>
                )}
                {canReview && (
                  <form action={saveEventReview} className="flex flex-col gap-2">
                    {hidden}
                    <input type="hidden" name="player_id" value={p.id} />
                    <div className="flex flex-wrap gap-2">
                      {MATCH_ASPECTS.map((a) => (
                        <label key={a} className="flex flex-col text-xs font-medium">
                          {t(`aspect.${a}`)}
                          <Stars name={a} value={mine?.[a]} />
                        </label>
                      ))}
                    </div>
                    <input name="went_well" defaultValue={mine?.went_well ?? ""} placeholder={t("noteKind.good")} aria-label={t("noteKind.good")} className="input text-sm" />
                    <input name="work_points" defaultValue={mine?.work_points ?? ""} placeholder={t("noteKind.work_point")} aria-label={t("noteKind.work_point")} className="input text-sm" />
                    <textarea name="report" defaultValue={mine?.report ?? ""} rows={3} placeholder={t("reportPlaceholder")} aria-label={t("reportPlaceholder")} className="input text-sm" />
                    <InternalNoteField value={myNotes.get(p.id)} />
                    <button className="btn-secondary self-start">{tt("save")}</button>
                  </form>
                )}
              </div>
            );
          })}
        </section>
      )}

      {tab === "players" && canEdit && (
        <section id="players" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("selection")}</h2>
          <p className="text-xs text-slate-500">{t("selectionHelp")}</p>
          <form action={setEventPlayers} className="flex flex-col gap-2">
            {hidden}
            <ul className="grid gap-1 text-sm grid-cols-1 sm:grid-cols-2">
              {(clubPlayers ?? []).map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="player_id" value={p.id} defaultChecked={chosenIds.has(p.id)} />
                    {p.first_name} {p.last_name}
                    {p.ranking ? <span className="text-xs text-slate-500">{p.ranking}</span> : null}
                  </label>
                </li>
              ))}
            </ul>
            <button className="btn-secondary self-start">{tt("save")}</button>
          </form>
        </section>
      )}

      {tab === "edit" && canEdit && (
        <details className="card" open>
          <summary className="cursor-pointer font-semibold">{t("editEvent")}</summary>
          <form action={updateEvent} className="mt-3 grid gap-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <label className={label}>
              {t("kindLabel")}
              <select name="kind" defaultValue={event.kind} className="input">
                {EVENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kind.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              {t("name")}
              <input name="name" required defaultValue={event.name} className="input" />
            </label>
            <label className={label}>
              {t("date")}
              <input name="date" type="date" required defaultValue={event.date} className="input" />
            </label>
            <label className={label}>
              {t("location")}
              <input name="location" defaultValue={event.location ?? ""} className="input" />
            </label>
            <EventExtraFields value={event} />
            <button className="btn-secondary self-start">{tt("save")}</button>
          </form>
          <form action={deleteEvent} data-confirm className="mt-4 border-t border-slate-100 pt-3">
            {hidden}
            <p className="mb-2 text-xs text-slate-500">{t("deleteHelp")}</p>
            <button className="btn-secondary text-red-700">{t("deleteEvent")}</button>
          </form>
        </details>
      )}
    </div>
  );
}

