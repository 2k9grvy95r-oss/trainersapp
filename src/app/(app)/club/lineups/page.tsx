import { getFormatter, getTranslations } from "next-intl/server";
import { RouteLink } from "@/components/route-link";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate } from "@/lib/volunteer";
import { addDrive, answerLineup, savePreference, saveWeekdays } from "../actions";

type Lineup = {
  event_id: string; player_id: string; player: string; date: string; start_time: string | null; team: string | null;
  opponent: string | null; is_home: boolean | null; location: string | null; lineup_position: number; status: string;
};

// My interclub lineups (and my children's): confirm or decline, and the weekdays I can never play.
export default async function MyLineupsPage({ searchParams }: PageProps<"/club/lineups">) {
  const sp = await searchParams;
  const t = await getTranslations("interclub");
  const tc = await getTranslations("competition");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const [{ data: lineupsData }, { data: own }, { data: children }, { data: rules }] = await Promise.all([
    supabase.rpc("my_interclub_lineups"),
    supabase.from("player").select("id, first_name, last_name, club_id").eq("user_id", user.id).eq("active", true),
    supabase.from("parent_child").select("player:player_id(id, first_name, last_name, club_id)").eq("parent_id", user.id),
    supabase.from("player_weekday_rule").select("player_id, weekday, note"),
  ]);
  const lineups = (lineupsData ?? []) as Lineup[];
  type P = { id: string; first_name: string; last_name: string; club_id: string };
  const players = [
    ...((own ?? []) as P[]),
    ...((children ?? []) as unknown as { player: P | null }[]).map((c) => c.player).filter((p): p is P => !!p),
  ].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
  const clubIds = [...new Set(players.map((p) => p.club_id))];
  const [{ data: settings }, { data: prefRows }] = await Promise.all([
    clubIds.length
      ? supabase.from("interclub_setting").select("club_id, prefs_open, prefs_season").in("club_id", clubIds).eq("prefs_open", true)
      : Promise.resolve({ data: [] }),
    players.length
      ? supabase.from("interclub_preference").select("player_id, season, wants, team_wish, per_month, veterans, note").in("player_id", players.map((p) => p.id))
      : Promise.resolve({ data: [] }),
  ]);
  type Setting = { club_id: string; prefs_open: boolean; prefs_season: string | null };
  type PrefRow = { player_id: string; season: string; wants: string; team_wish: string | null; per_month: number | null; veterans: boolean; note: string | null };
  const openFor = new Map(((settings ?? []) as Setting[]).filter((x) => x.prefs_season).map((x) => [x.club_id, x.prefs_season as string]));
  const prefOf = (pid: string, season: string) => ((prefRows ?? []) as PrefRow[]).find((r) => r.player_id === pid && r.season === season);
  const ruleRows = (rules ?? []) as { player_id: string; weekday: number; note: string | null }[];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const weekdayName = (n: number) => format.dateTime(dayDate(`2024-01-0${n}`), { weekday: "long", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("myLineups")}</h1>
        <p className="page-sub">{t("myLineupsHelp")}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      {lineups.length ? (
        lineups.map((l) => (
          <section key={`${l.event_id}-${l.player_id}`} className="card flex flex-col gap-2 text-sm">
            <div className="font-semibold">{l.team} – {l.opponent}</div>
            <div className="text-xs text-slate-500">
              {day(l.date)} {l.start_time?.slice(0, 5)} · {l.is_home ? t("home") : t("away")}{l.location ? ` · ${l.location}` : ""} <RouteLink to={l.location} />
            </div>
            <div>{t("selected", { player: l.player, position: l.lineup_position })}</div>
            <div className="flex flex-wrap items-center gap-2">
              {(["yes", "no"] as const).map((s) => (
                <form key={s} action={answerLineup}>
                  <input type="hidden" name="event_id" value={l.event_id} />
                  <input type="hidden" name="player_id" value={l.player_id} />
                  <input type="hidden" name="status" value={s} />
                  <button className={`chip ${l.status === s ? (s === "yes" ? "bg-emerald-600 text-white" : "bg-red-600 text-white") : ""}`}>
                    {t(s === "yes" ? "iPlay" : "iCannot")}
                  </button>
                </form>
              ))}
            </div>
            {l.is_home === false && (
              <form action={addDrive} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                <input type="hidden" name="event_id" value={l.event_id} />
                <input type="hidden" name="player_id" value={l.player_id} />
                <span className="text-xs text-slate-600">{tc("iDrove")}</span>
                <input name="km" required inputMode="decimal" className="input w-24 py-1" placeholder="km" aria-label={tc("kmBothWays")} />
                <button className="chip">{tc("registerDrive")}</button>
              </form>
            )}
          </section>
        ))
      ) : (
        <p className="card text-sm text-slate-600">{t("noLineups")}</p>
      )}

      {players.filter((p) => openFor.has(p.club_id)).map((p) => {
        const season = openFor.get(p.club_id) as string;
        const pr = prefOf(p.id, season);
        return (
          <form key={`pref-${p.id}`} action={savePreference} className="card flex flex-col gap-2 text-sm">
            <input type="hidden" name="player_id" value={p.id} />
            <h2 className="font-semibold">{tc("prefsFor", { player: `${p.first_name} ${p.last_name}`, season })}</h2>
            <p className="text-xs text-slate-500">{tc("prefsHelp")}</p>
            <div className="flex flex-wrap gap-3">
              {(["yes", "maybe", "no"] as const).map((w) => (
                <label key={w} className="flex items-center gap-1">
                  <input type="radio" name="wants" value={w} defaultChecked={(pr?.wants ?? "yes") === w} />
                  {tc(`wants_${w}`)}
                </label>
              ))}
            </div>
            <input name="team_wish" className="input" defaultValue={pr?.team_wish ?? ""} placeholder={tc("teamWish")} aria-label={tc("teamWish")} />
            <label className="flex items-center gap-2">
              <span className="text-xs text-slate-600">{tc("perMonth")}</span>
              <input name="per_month" type="number" min={0} max={8} className="input w-20 py-1" defaultValue={pr?.per_month ?? ""} />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="veterans" defaultChecked={pr?.veterans ?? false} />
              {tc("veterans")}
            </label>
            <input name="note" className="input" defaultValue={pr?.note ?? ""} placeholder={tc("prefsNote")} aria-label={tc("prefsNote")} />
            <button className="btn-primary self-start">{t("save")}</button>
          </form>
        );
      })}

      {players.map((p) => {
        const mine = ruleRows.filter((r) => r.player_id === p.id);
        return (
          <form key={p.id} action={saveWeekdays} className="card flex flex-col gap-2 text-sm">
            <input type="hidden" name="player_id" value={p.id} />
            <h2 className="font-semibold">{t("weekdaysTitle", { player: `${p.first_name} ${p.last_name}` })}</h2>
            <p className="text-xs text-slate-500">{t("weekdaysHelp")}</p>
            <div className="flex flex-wrap gap-3">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <label key={n} className="flex items-center gap-1">
                  <input type="checkbox" name="weekday" value={n} defaultChecked={mine.some((r) => r.weekday === n)} />
                  {weekdayName(n)}
                </label>
              ))}
            </div>
            <input name="note" className="input" defaultValue={mine[0]?.note ?? ""} placeholder={t("weekdaysNote")} aria-label={t("note")} />
            <button className="btn-primary self-start">{t("save")}</button>
          </form>
        );
      })}
      <p className="text-xs text-slate-500">{t("absenceHint")}</p>
    </div>
  );
}
