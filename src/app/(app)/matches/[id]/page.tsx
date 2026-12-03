import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { EVENT_KINDS } from "@/lib/matches";
import { addMatch, deleteEvent, setEventPlayers, updateEvent } from "../actions";

type Player = { id: string; first_name: string; last_name: string; ranking: string | null };

// One interclub or tournament day: selection, matches and links to the coach rating.
export default async function EventPage({ params, searchParams }: PageProps<"/matches/[id]">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("matches");
  const tt = await getTranslations("trainings");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: event } = await supabase.from("event").select("id, club_id, kind, name, date, location, club(name)").eq("id", id).maybeSingle();
  if (!event) notFound();
  const [{ data: canEdit }, { data: selected }, { data: matches }] = await Promise.all([
    supabase.rpc("can_edit_event", { p_event: id }),
    supabase.from("event_player").select("player(id, first_name, last_name, ranking)").eq("event_id", id),
    supabase
      .from("match")
      .select("id, player_id, opponent_name, opponent_ranking, sets, won, match_rating(stars)")
      .eq("event_id", id)
      .order("created_at"),
  ]);
  const chosen = (selected ?? [])
    .map((r) => r.player as unknown as Player | null)
    .filter((p): p is Player => !!p)
    .sort((a, b) => a.last_name.localeCompare(b.last_name));
  const chosenIds = new Set(chosen.map((p) => p.id));
  const { data: clubPlayers } = canEdit
    ? await supabase.from("player").select("id, first_name, last_name, ranking").eq("club_id", event.club_id).order("last_name").order("first_name")
    : { data: [] };
  const club = event.club as unknown as { name: string } | null;
  const hidden = <input type="hidden" name="event_id" value={id} />;
  const label = "flex flex-col gap-1 text-sm font-medium";
  const byPlayer = new Map<string, NonNullable<typeof matches>>();
  for (const m of matches ?? []) byPlayer.set(m.player_id, [...(byPlayer.get(m.player_id) ?? []), m]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/matches" className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <h1 className="text-2xl font-bold">{event.name}</h1>
        <p className="text-slate-600">
          {t(`kind.${event.kind}`)} · {format.dateTime(new Date(event.date), { dateStyle: "full" })}
          {event.location ? ` · ${event.location}` : ""} · {club?.name}
        </p>
      </div>
      <Flash msg={msg} />

      <section id="matches" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("matchesTitle")}</h2>
        {!chosen.length && <p className="text-sm text-slate-600">{t("noPlayers")}</p>}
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
                </span>
                <ul className="flex flex-col gap-1 pl-3 text-sm">
                  {ms.map((m) => {
                    const stars = (m.match_rating ?? []) as { stars: number }[];
                    const avg = stars.length ? stars.reduce((s, r) => s + r.stars, 0) / stars.length : null;
                    return (
                      <li key={m.id}>
                        <Link href={`/matches/${id}/m/${m.id}`} className="text-brand hover:underline">
                          {m.won == null ? "·" : m.won ? "✅" : "❌"} {t("vs")} {m.opponent_name || t("unknownOpponent")}
                          {m.opponent_ranking ? ` (${m.opponent_ranking})` : ""}
                        </Link>
                        {m.sets?.length ? <span className="ml-1 text-slate-500">{m.sets.join(" ")}</span> : null}
                        {avg != null && <span className="ml-1 text-amber-600">★ {avg.toFixed(1)}</span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
        {canEdit && chosen.length > 0 && (
          <form action={addMatch} className="grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2">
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
            <label className={label}>
              {t("opponent")}
              <input name="opponent_name" className="input" />
            </label>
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

      {canEdit && (
        <section id="players" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("selection")}</h2>
          <p className="text-xs text-slate-500">{t("selectionHelp")}</p>
          <form action={setEventPlayers} className="flex flex-col gap-2">
            {hidden}
            <ul className="grid gap-1 text-sm sm:grid-cols-2">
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

      {canEdit && (
        <details className="card">
          <summary className="cursor-pointer font-semibold">{t("editEvent")}</summary>
          <form action={updateEvent} className="mt-3 grid gap-3 sm:grid-cols-2">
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
            <button className="btn-secondary self-start">{tt("save")}</button>
          </form>
          <form action={deleteEvent} className="mt-4 border-t border-slate-100 pt-3">
            {hidden}
            <p className="mb-2 text-xs text-slate-500">{t("deleteHelp")}</p>
            <button className="btn-secondary text-red-700">{t("deleteEvent")}</button>
          </form>
        </details>
      )}
    </div>
  );
}
