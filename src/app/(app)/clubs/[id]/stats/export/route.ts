import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { toCsv } from "@/lib/club-report";
import { STATS_PARTS, pctOf, type ClubStats, type StatsPart } from "@/lib/club-stats";

type Cell = string | number | null | undefined;

// Excel export of one block of the club statistics. Same names as on screen (the database
// filters them per role); every export is written to the audit log.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
  const part = sp.part as StatsPart;
  if (!STATS_PARTS.includes(part)) return NextResponse.json({ error: "part" }, { status: 400 });
  const period = readPeriod(sp);
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "login" }, { status: 401 });

  const { data, error } = await supabase.rpc("club_statistics", { p_club: id, p_from: period.from, p_to: period.to });
  if (error || !data) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  const s = data as ClubStats;
  if (part === "trainers" && !s.trainers) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  const { error: logError } = await supabase.rpc("log_club_stats_export", { p_club: id, p_part: part });
  if (logError) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  const t = await getTranslations("clubStats");
  const tt = await getTranslations("tags");

  const rows: Cell[][] = [];
  const kv = (label: string, value: Cell) => rows.push([label, value]);
  const blank = () => rows.push([]);
  if (part === "members") {
    const m = s.members;
    kv(t("players"), m.players);
    kv(t("new"), m.new);
    kv(t("withLogin"), m.with_login);
    kv(t("active"), m.active);
    kv(t("leftHanded"), m.left_handed);
    blank();
    rows.push([t("ages"), t("players")], ...m.ages.map((a) => [a.group, a.count]));
    blank();
    rows.push([t("rankingLetters"), t("players")], ...m.rankings.map((a) => [a.letter, a.count]));
  } else if (part === "training") {
    const x = s.training;
    kv(t("given"), x.given);
    kv(t("cancelled"), x.cancelled);
    kv(t("attendance"), x.attendance);
    blank();
    rows.push([t("perGroup"), t("attendance"), t("players")], ...x.per_group.map((g) => [g.name, g.pct, g.players]));
    blank();
    rows.push([t("exercises"), t("used"), "★"], ...x.exercises.map((e) => [`${e.number ?? ""}${e.variant ?? ""} ${e.title}`.trim(), e.used, e.avg]));
    if (x.players.length) {
      blank();
      rows.push([t("player"), t("trainings"), t("attendance"), "★"], ...x.players.map((p) => [p.name, p.total, p.pct, p.avg]));
    }
  } else if (part === "interclub") {
    const x = s.interclub;
    kv(t("games"), x.games);
    kv(t("won"), x.won);
    blank();
    rows.push([t("team"), t("division"), t("won"), t("drawn"), t("lost")], ...x.teams.map((e) => [e.team, e.division, e.won, e.drawn, e.lost]));
    blank();
    rows.push([t("score"), t("count")], ...x.scores.map((e) => [e.score.replace("-", " - "), e.count]));
    blank();
    rows.push([t("opponentRanking"), t("games"), t("won"), t("winPct")], ...x.per_ranking.map((e) => [e.ranking, e.played, e.won, pctOf(e.won, e.played)]));
    if (x.players.length) {
      blank();
      rows.push([t("player"), t("ranking"), t("games"), t("won"), t("winPct")], ...x.players.map((p) => [p.name, p.ranking, p.played, p.won, pctOf(p.won, p.played)]));
    }
  } else if (part === "tournaments") {
    const x = s.tournaments;
    kv(t("events"), x.events);
    kv(t("participants"), x.participants);
    kv(t("games"), x.games);
    kv(t("won"), x.won);
    blank();
    rows.push([t("country"), t("events")], ...x.countries.map((c) => [c.country, c.events]));
    if (x.placings.length) {
      blank();
      rows.push([t("player"), t("event"), t("date"), t("country"), t("result")], ...x.placings.map((p) => [p.player, p.event, p.date, p.country, p.result]));
    }
  } else if (part === "rankings") {
    const x = s.rankings;
    kv(t("up"), x.up);
    kv(t("down"), x.down);
    kv(t("same"), x.same);
    blank();
    rows.push([t("rankingLetters"), t("now"), t("before")], ...x.distribution.map((d) => [d.letter, d.now, d.before]));
    if (x.movers.length) {
      blank();
      rows.push([t("player"), t("from"), t("to")], ...x.movers.map((d) => [d.name, d.from, d.to]));
    }
  } else if (part === "development") {
    const x = s.development;
    kv(t("technique"), x.technique);
    kv(t("goalsOpen"), x.goals?.open);
    kv(t("goalsAchieved"), x.goals?.achieved);
    kv(t("goalsDropped"), x.goals?.dropped);
    blank();
    rows.push([t("workPoints"), t("points"), t("errors")], ...x.work_points.map((w) => [tt(`stroke.${w.stroke}`), w.points, w.errors]));
  } else if (part === "trainers") {
    rows.push([t("trainer"), t("given"), t("rated"), t("attendance")], ...s.trainers!.map((x) => [x.name, x.given, x.rated, x.attendance]));
  } else {
    kv(t("liveGames"), s.live.games);
    kv(t("followers"), s.live.followers);
  }

  const safe = (s.club ?? "club").normalize("NFD").replace(/[^\w-]+/g, "_").replace(/_+/g, "_");
  return new NextResponse(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safe}_${part}_${period.from}_${period.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
