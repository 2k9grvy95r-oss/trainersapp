import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { EXPORT_PARTS, toCsv, type ClubReport, type ExportPart } from "@/lib/club-report";

// Excel export of one table of the club report. The database checks the rights and logs it.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
  const part = sp.part as ExportPart;
  if (!EXPORT_PARTS.includes(part)) return NextResponse.json({ error: "part" }, { status: 400 });
  const period = readPeriod(sp);
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "login" }, { status: 401 });

  const { data, error } = await supabase.rpc("club_report", { p_club: id, p_from: period.from, p_to: period.to });
  if (error || !data) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  const { error: logError } = await supabase.rpc("log_report_export", { p_club: id, p_part: part });
  if (logError) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  const r = data as ClubReport;
  const t = await getTranslations("clubReport");

  let rows: (string | number | null)[][];
  if (part === "groups") {
    rows = [
      [t("group"), t("players"), t("given"), t("cancelled"), t("attendancePct"), t("avgStars"), t("trainers")],
      ...r.groups.map((g) => [g.name, g.players, g.given, g.cancelled, g.attendance, g.avg, g.trainers]),
    ];
  } else if (part === "trainers") {
    rows = [
      [t("trainer"), t("given"), t("cancelled"), t("groups"), t("evaluated"), t("rated"), t("attendancePct"), t("avgStars")],
      ...r.trainers.map((x) => [x.name, x.given, x.cancelled, x.groups, x.evaluated, x.rated, x.attendance, x.avg]),
    ];
  } else {
    rows = [
      [t("player"), t("birthYear"), t("ranking"), t("trainings"), t("attended"), t("attendancePct"), t("avgStars"), t("matchesPlayed"), t("matchesWon")],
      ...r.players.map((p) => [p.name, p.birth_year, p.ranking, p.total, p.attended, p.pct, p.avg, p.played, p.won]),
    ];
  }
  const { data: club } = await supabase.from("club").select("name").eq("id", id).maybeSingle();
  const safe = (club?.name ?? "club").normalize("NFD").replace(/[^\w-]+/g, "_").replace(/_+/g, "_");
  return new NextResponse(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safe}_${part}_${period.from}_${period.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
