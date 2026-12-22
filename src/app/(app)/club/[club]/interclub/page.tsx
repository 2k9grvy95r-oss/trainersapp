import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LineupBoard } from "@/components/lineup-board";
import { RoundNav } from "@/components/round-nav";
import { RuleLink } from "@/components/rule-link";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { dayDate, todayBrussels } from "@/lib/volunteer";
import { byeTeams, byRanking, pickRound, seasonRounds, type InterclubBoard, type SeasonMatch } from "@/lib/club";
import { deleteTeam, importTabtTeams, saveTeam, setTeamPlayers } from "../../actions";

const TABS = ["week", "teams"] as const;

type Team = { id: string; name: string; division: string | null; size: number; captain_player_id: string | null; sort: number };
type Published = {
  event_id: string; date: string; start_time: string | null; team: string | null; opponent: string | null;
  is_home: boolean | null; note: string | null; lineup_position: number; player: string; status: string;
};

// Interclub of one club. The interclubleider makes the lineups per competition week; everybody of the
// club sees the published lineups.
export default async function InterclubPage({ params, searchParams }: PageProps<"/club/[club]/interclub">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/interclub`;
  const tab = await pickTab(sp, path, TABS);
  const t = await getTranslations("interclub");
  const tc = await getTranslations("competition");
  const tco = await getTranslations("competitionExtra");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  // Notifications link to a day ("from"); the screen itself links to a competition week ("round").
  const from = typeof sp.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : undefined;

  const [{ data: clubRow }, { data: manage }, { data: seasonMatches }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.rpc("interclub_season_matches", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const rounds = seasonRounds((seasonMatches ?? []) as SeasonMatch[]);
  const round = pickRound(rounds, today, typeof sp.round === "string" ? sp.round : undefined, from);
  const inRound = new Set(round?.matches.map((m) => m.event_id));
  const print = round && `round=${encodeURIComponent(round.key)}`;
  const bye = round ? byeTeams(rounds, round) : [];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  // --- Not the interclubleider: published lineups of the week ---
  if (!manage) {
    const { data } = round ? await supabase.rpc("club_published_lineups", { p_club: club, p_from: round.from, p_to: round.to }) : { data: null };
    const rows = ((data ?? []) as Published[]).filter((r) => inRound.has(r.event_id));
    const matches = [...new Map(rows.map((r) => [r.event_id, r])).values()];
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="page-sub">{clubRow.name}</p>
        </div>
        <TabBack href="/club" label={t("club")} tab={null} />
        {round && <RoundNav rounds={rounds} current={round} href={`${path}?tab=week`} showComplete={false} />}
        {matches.length ? (
          matches.map((m) => (
            <section key={m.event_id} className="card flex flex-col gap-1 text-sm">
              <div className="font-semibold">{m.team} – {m.opponent}</div>
              <div className="text-xs text-slate-500">{day(m.date)} {m.start_time?.slice(0, 5)} · {m.is_home ? t("home") : t("away")}</div>
              <ol className="mt-1 list-decimal pl-5">
                {rows.filter((r) => r.event_id === m.event_id).map((r) => (
                  <li key={r.lineup_position}>{r.player} {r.status === "yes" ? "✓" : r.status === "no" ? "✗" : ""}</li>
                ))}
              </ol>
              {m.note && <p className="text-xs text-slate-600">{m.note}</p>}
            </section>
          ))
        ) : (
          <p className="card text-sm text-slate-600">{t("noPublished")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {matches.length > 0 && <Link href={`${path}/print?${print}`} className="btn-secondary">{t("printWeek")}</Link>}
          {matches.length > 0 && <Link href={`${path}/order?${print}`} className="btn-secondary">{t("orderPrint")}</Link>}
          <Link href={`${path}/calendar`} className="btn-secondary">{t("calendarTitle")}</Link>
          <Link href="/club/lineups" className="btn-secondary">{t("myLineups")}</Link>
          <Link href={`/club/${club}/digest`} className="btn-secondary">{tc("digestTitle")}</Link>
        </div>
      </div>
    );
  }

  // --- The interclubleider ---
  const [{ data: boardData }, { data: teamsData }, { data: teamPlayers }, { data: season }] = await Promise.all([
    tab === "week" && round ? supabase.rpc("interclub_board", { p_club: club, p_from: round.from, p_to: round.to }) : Promise.resolve({ data: null }),
    supabase.from("interclub_team").select("id, name, division, size, captain_player_id, sort").eq("club_id", club).order("sort").order("name"),
    supabase.from("interclub_team_player").select("team_id, player_id, sort"),
    supabase.from("season").select("id").eq("is_current", true).maybeSingle(),
  ]);
  const teams = (teamsData ?? []) as Team[];
  const all = boardData as InterclubBoard | null;
  // Only this competition week; other matches on the same days stay in the background.
  const board = all && {
    ...all,
    matches: all.matches.filter((m) => inRound.has(m.id)),
    elsewhere: all.matches.filter((m) => !inRound.has(m.id)),
  };
  const { data: allPlayers } =
    tab === "teams" ? await supabase.rpc("interclub_board", { p_club: club, p_from: today, p_to: today }) : { data: null };
  const players = [...((board ?? (allPlayers as InterclubBoard | null))?.players ?? [])].sort(byRanking);
  const tp = (teamPlayers ?? []) as { team_id: string; player_id: string; sort: number }[];
  const back = (name: string) => <input type="hidden" name="back" value={`${path}?tab=${name}`} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href={tab ? path : "/club"} label={tab ? t("title") : t("club")} tab={tab} />
      <Flash msg={sp.msg} />

      {!tab && (
        <Tiles
          items={[
            { href: `${path}?tab=week`, title: t("week"), sub: t("weekSub"), icon: "trophy", tone: "amber" },
            { href: `${path}?tab=teams`, title: t("teams"), sub: t("teamCount", { count: teams.length }), icon: "groups", tone: "blue" },
            { href: `${path}/calendar`, title: t("calendarTitle"), sub: t("calendarSub"), icon: "trainings", tone: "violet" },
            { href: `/club/${club}/drives`, title: tc("drivesTitle"), sub: tc("drivesSub"), icon: "map", tone: "teal" },
            { href: `/club/${club}/digest`, title: tc("digestTitle"), sub: tc("digestSub"), icon: "mail", tone: "violet" },
            { href: `/club/${club}/prefs`, title: tc("prefsTitle"), sub: tc("prefsSub"), icon: "list", tone: "rose" },
            { href: `/matches/standings?club=${club}`, title: tco("standings"), sub: tco("standingsSub"), icon: "chart", tone: "teal" },
            { href: "/club/lineups", title: t("myLineups"), icon: "user", tone: "slate" },
          ]}
        />
      )}

      {tab === "week" && !round && <p className="card text-sm text-slate-600">{t("noSeasonMatches")}</p>}
      {tab === "week" && round && board && (
        <>
          <RoundNav rounds={rounds} current={round} href={`${path}?tab=week`} showComplete />
          <LineupBoard key={round.key} club={club} server={board} fixed={tp} category={round.category} />
          {bye.length > 0 && <p className="card text-sm text-amber-900">{t("bye", { teams: bye.join(", ") })} <RuleLink rule="bye" label={t("rule")} /></p>}
          <div className="flex flex-wrap gap-2">
            <Link href={`${path}/print?${print}`} className="btn-secondary">{t("printWeek")}</Link>
            {round.category !== "leisure" && <Link href={`${path}/order?${print}`} className="btn-secondary">{t("orderPrint")}</Link>}
            {round.category === "cup" && <Link href="/matches/handicap" className="btn-secondary">{t("handicapTitle")}</Link>}
          </div>
        </>
      )}

      {tab === "teams" && (
        <>
          <p className="text-xs text-slate-500">{t("teamsHelp")}</p>
          {teams.map((team) => {
            const members = new Set(tp.filter((x) => x.team_id === team.id).map((x) => x.player_id));
            return (
              <section key={team.id} className="card flex flex-col gap-2 text-sm">
                <form action={saveTeam} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="club_id" value={club} />
                  <input type="hidden" name="id" value={team.id} />
                  {back("teams")}
                  <label className="flex flex-1 flex-col gap-1">
                    <span className="label">{t("teamName")}</span>
                    <input name="name" required className="input" defaultValue={team.name} />
                  </label>
                  <label className="flex flex-1 flex-col gap-1">
                    <span className="label">{t("division")}</span>
                    <input name="division" className="input" defaultValue={team.division ?? ""} />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="label">{t("size")}</span>
                    <input name="size" type="number" min={1} max={6} className="input w-20" defaultValue={team.size} />
                  </label>
                  <button className="btn-secondary">{t("save")}</button>
                </form>
                <details>
                  <summary className="cursor-pointer text-brand">{t("fixedPlayers", { count: members.size })}</summary>
                  <form action={setTeamPlayers} className="mt-2 flex flex-col gap-2">
                    <input type="hidden" name="team_id" value={team.id} />
                    {back("teams")}
                    <div className="grid max-h-72 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                      {players.map((p) => (
                        <label key={p.id} className="flex items-center gap-2">
                          <input type="checkbox" name="player" value={p.id} defaultChecked={members.has(p.id)} />
                          {p.name}{p.ranking ? ` (${p.ranking})` : ""}
                        </label>
                      ))}
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="label">{t("captain")}</span>
                      <select name="captain_player_id" className="input" defaultValue={team.captain_player_id ?? ""}>
                        <option value="">–</option>
                        {players.filter((p) => members.has(p.id)).map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                      <span className="text-xs text-slate-500">{t("captainHelp")}</span>
                    </label>
                    <button className="btn-primary self-start">{t("save")}</button>
                  </form>
                </details>
                <form action={deleteTeam} data-confirm className="self-end">
                  <input type="hidden" name="id" value={team.id} />
                  {back("teams")}
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </section>
            );
          })}
          <form action={saveTeam} className="card flex flex-wrap items-end gap-2 text-sm">
            <input type="hidden" name="club_id" value={club} />
            <input type="hidden" name="season_id" value={season?.id ?? ""} />
            {back("teams")}
            <label className="flex flex-1 flex-col gap-1">
              <span className="label">{t("newTeam")}</span>
              <input name="name" required className="input" placeholder={t("teamPlaceholder", { club: clubRow.name })} />
            </label>
            <label className="flex flex-1 flex-col gap-1">
              <span className="label">{t("division")}</span>
              <input name="division" className="input" placeholder={t("divisionPlaceholder")} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{t("size")}</span>
              <input name="size" type="number" min={1} max={6} className="input w-20" defaultValue={4} />
            </label>
            <button className="btn-primary">{t("add")}</button>
          </form>
          <form action={importTabtTeams} className="self-start">
            <input type="hidden" name="club_id" value={club} />
            <input type="hidden" name="season_id" value={season?.id ?? ""} />
            {back("teams")}
            <button className="btn-secondary">{t("importTabt")}</button>
          </form>
        </>
      )}
    </div>
  );
}
