import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import { byRanking, canLineUp, lineupWarnings, playerProblem, type InterclubBoard } from "@/lib/club";
import { deleteTeam, importTabtTeams, saveLineup, saveTeam, setTeamPlayers } from "../../actions";

const TABS = ["week", "teams"] as const;

type Team = { id: string; name: string; division: string | null; size: number; captain_player_id: string | null; sort: number };
type Published = {
  event_id: string; date: string; start_time: string | null; team: string | null; opponent: string | null;
  is_home: boolean | null; note: string | null; lineup_position: number; player: string; status: string;
};

// Monday of the week of a date.
function monday(d: string) {
  const day = dayDate(d).getUTCDay();
  return addDaysIso(d, day === 0 ? -6 : 1 - day);
}

// Interclub of one club. The interclubleider makes the lineups per week; everybody of the
// club sees the published lineups.
export default async function InterclubPage({ params, searchParams }: PageProps<"/club/[club]/interclub">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/interclub`;
  const tab = await pickTab(sp, path, TABS);
  const t = await getTranslations("interclub");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const from = monday(typeof sp.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : today);
  const to = addDaysIso(from, 6);
  const showAll = sp.all === "1";

  const [{ data: clubRow }, { data: manage }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const weekNav = (tabName: string) => (
    <div className="flex items-center justify-between text-sm">
      <Link href={`${path}?tab=${tabName}&from=${addDaysIso(from, -7)}`} className="chip">← {t("prevWeek")}</Link>
      <span className="font-medium">{day(from)} – {day(to)}</span>
      <Link href={`${path}?tab=${tabName}&from=${addDaysIso(from, 7)}`} className="chip">{t("nextWeek")} →</Link>
    </div>
  );

  // --- Not the interclubleider: published lineups of the week ---
  if (!manage) {
    const { data } = await supabase.rpc("club_published_lineups", { p_club: club, p_from: from, p_to: to });
    const rows = (data ?? []) as Published[];
    const matches = [...new Map(rows.map((r) => [r.event_id, r])).values()];
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="page-sub">{clubRow.name}</p>
        </div>
        <TabBack href="/club" label={t("club")} tab={null} />
        {weekNav("week")}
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
        <Link href="/club/lineups" className="btn-secondary self-start">{t("myLineups")}</Link>
      </div>
    );
  }

  // --- The interclubleider ---
  const [{ data: boardData }, { data: teamsData }, { data: teamPlayers }, { data: season }] = await Promise.all([
    tab === "week" ? supabase.rpc("interclub_board", { p_club: club, p_from: from, p_to: to }) : Promise.resolve({ data: null }),
    supabase.from("interclub_team").select("id, name, division, size, captain_player_id, sort").eq("club_id", club).order("sort").order("name"),
    supabase.from("interclub_team_player").select("team_id, player_id, sort"),
    supabase.from("season").select("id").eq("is_current", true).maybeSingle(),
  ]);
  const teams = (teamsData ?? []) as Team[];
  const board = boardData as InterclubBoard | null;
  const { data: allPlayers } =
    tab === "teams" ? await supabase.rpc("interclub_board", { p_club: club, p_from: today, p_to: today }) : { data: null };
  const players = [...((board ?? (allPlayers as InterclubBoard | null))?.players ?? [])].sort(byRanking);
  const tp = (teamPlayers ?? []) as { team_id: string; player_id: string; sort: number }[];
  const teamName = new Map(teams.map((x) => [x.id, x.name]));
  const back = (name: string) => <input type="hidden" name="back" value={`${path}?tab=${name}${name === "week" ? `&from=${from}` : ""}`} />;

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
            { href: "/club/lineups", title: t("myLineups"), icon: "user", tone: "slate" },
          ]}
        />
      )}

      {tab === "week" && board && (
        <>
          {weekNav("week")}
          <p className="text-xs text-slate-500">
            {t("weekHelp")}{" "}
            <Link href={`${path}?tab=week&from=${from}${showAll ? "" : "&all=1"}`} className="text-brand">{showAll ? t("onlyEligible") : t("showAll")}</Link>
          </p>
          {board.matches.length === 0 && <p className="card text-sm text-slate-600">{t("noMatches")}</p>}
          {board.matches.map((m) => {
            const warnings = lineupWarnings(board, m);
            const inTeam = new Set(tp.filter((x) => x.team_id === m.team_id).map((x) => x.player_id));
            const chosen = new Set(m.lineup.map((l) => l.player));
            const ordered = [...players]
              .filter((p) => showAll || chosen.has(p.id) || canLineUp(p, m))
              .sort((a, b) => Number(inTeam.has(b.id)) - Number(inTeam.has(a.id)) || byRanking(a, b));
            const slots = Math.max(m.size, m.lineup.length);
            return (
              <form key={m.id} action={saveLineup} className="card flex flex-col gap-2 text-sm">
                <input type="hidden" name="event_id" value={m.id} />
                {back("week")}
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="font-semibold">{m.team} – {m.opponent}</div>
                  <span className={`chip text-xs ${m.published ? "bg-emerald-600 text-white" : ""}`}>{m.published ? t("published") : t("draft")}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {day(m.date)} {m.time ?? ""} · {m.is_home ? t("home") : t("away")}{m.division ? ` · ${m.division}` : ""}{m.score ? ` · ${m.score}` : ""}
                </div>
                {!m.team_id && <p className="text-xs text-amber-700">{t("noTeam")}</p>}
                {Array.from({ length: slots }, (_, i) => {
                  const cur = m.lineup.find((l) => l.position === i + 1);
                  return (
                    <label key={i} className="flex items-center gap-2">
                      <span className="w-5 text-right text-slate-500">{i + 1}.</span>
                      <select name="pos" defaultValue={cur?.player ?? ""} className="input flex-1 py-1" aria-label={t("position", { n: i + 1 })}>
                        <option value="">–</option>
                        {ordered.map((p) => {
                          const problem = playerProblem(p, m);
                          const teamsOf = p.teams.map((x) => teamName.get(x)).filter(Boolean).join(", ");
                          return (
                            <option key={p.id} value={p.id}>
                              {problem ? "⚠ " : ""}{p.name}{p.ranking ? ` (${p.ranking})` : ""}{teamsOf ? ` · ${teamsOf}` : ""}{problem ? ` · ${t(`problem_${problem}`)}` : ""}
                            </option>
                          );
                        })}
                      </select>
                      {cur && <span className="w-6 text-center">{cur.status === "yes" ? "✓" : cur.status === "no" ? "✗" : "…"}</span>}
                    </label>
                  );
                })}
                {warnings.length > 0 && (
                  <ul className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {warnings.map((w, i) => (
                      <li key={i}>⚠ {t(`warn_${w.kind}`, { player: "player" in w ? w.player : "", have: "have" in w ? w.have : 0, need: "need" in w ? w.need : 0, other: "other" in w ? w.other : "" })}</li>
                    ))}
                  </ul>
                )}
                <input name="note" className="input" defaultValue={m.note ?? ""} placeholder={t("notePlaceholder")} aria-label={t("note")} />
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary" name="publish" value="0">{t("saveDraft")}</button>
                  <button className="btn-primary" name="publish" value="1">{m.published ? t("republish") : t("publish")}</button>
                </div>
              </form>
            );
          })}
          <p className="text-xs text-slate-500">{t("legend")}</p>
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
                <form action={deleteTeam} className="self-end">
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
