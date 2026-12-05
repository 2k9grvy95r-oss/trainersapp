import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate } from "@/lib/volunteer";
import { answerLineup, saveWeekdays } from "../actions";

type Lineup = {
  event_id: string; player_id: string; player: string; date: string; start_time: string | null; team: string | null;
  opponent: string | null; is_home: boolean | null; location: string | null; lineup_position: number; status: string;
};

// My interclub lineups (and my children's): confirm or decline, and the weekdays I can never play.
export default async function MyLineupsPage({ searchParams }: PageProps<"/club/lineups">) {
  const sp = await searchParams;
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const [{ data: lineupsData }, { data: own }, { data: children }, { data: rules }] = await Promise.all([
    supabase.rpc("my_interclub_lineups"),
    supabase.from("player").select("id, first_name, last_name").eq("user_id", user.id).eq("active", true),
    supabase.from("parent_child").select("player:player_id(id, first_name, last_name)").eq("parent_id", user.id),
    supabase.from("player_weekday_rule").select("player_id, weekday, note"),
  ]);
  const lineups = (lineupsData ?? []) as Lineup[];
  type P = { id: string; first_name: string; last_name: string };
  const players = [
    ...((own ?? []) as P[]),
    ...((children ?? []) as unknown as { player: P | null }[]).map((c) => c.player).filter((p): p is P => !!p),
  ].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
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
              {day(l.date)} {l.start_time?.slice(0, 5)} · {l.is_home ? t("home") : t("away")}{l.location ? ` · ${l.location}` : ""}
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
          </section>
        ))
      ) : (
        <p className="card text-sm text-slate-600">{t("noLineups")}</p>
      )}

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
