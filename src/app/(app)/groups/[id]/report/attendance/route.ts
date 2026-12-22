import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { excelResponse, writeXlsx, type Cell } from "@/lib/xlsx";

type Report = {
  trainings: { id: string; date: string; total: number }[];
  players: { id: string; name: string; total: number; attended: number; pct: number | null }[];
};

// Attendance of a group as an Excel file: one row per player, one column per training.
export async function GET(request: Request, { params }: RouteContext<"/groups/[id]/report/attendance">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const supabase = await createClient();
  const period = readPeriod(Object.fromEntries(new URL(request.url).searchParams));
  // The report checks who may see the group.
  const { data, error } = await supabase.rpc("group_report", { p_group: id, p_from: period.from, p_to: period.to });
  if (error || !data) return new Response("Not found", { status: 404 });
  const report = data as Report;
  const t = await getTranslations("groupReport");

  // Only trainings where someone was ticked, oldest first.
  const trainings = report.trainings.filter((x) => x.total > 0).sort((a, b) => a.date.localeCompare(b.date));
  const status = new Map<string, string>();
  for (let i = 0; i < trainings.length; i += 25) {
    const { data: rows, error: rowsError } = await supabase
      .from("attendance")
      .select("training_id, player_id, status")
      .in("training_id", trainings.slice(i, i + 25).map((x) => x.id));
    if (rowsError) return new Response("Error", { status: 500 });
    for (const r of rows ?? []) status.set(`${r.training_id}:${r.player_id}`, r.status);
  }
  const text = (s: string | undefined) =>
    s ? t(s as "present" | "late" | "excused" | "absent" | "injured") : "";
  const rows: Cell[][] = [
    [t("player"), ...trainings.map((x) => x.date), t("present"), t("trainings"), "%"],
    ...report.players.map((p): Cell[] => [
      p.name, ...trainings.map((x) => text(status.get(`${x.id}:${p.id}`))), p.attended, p.total, p.pct ?? "",
    ]),
  ];
  return excelResponse(
    writeXlsx(rows, [28, ...trainings.map(() => 12), 11, 11, 8], t("attendanceSheet")),
    `${t("attendanceSheet").toLowerCase()}-${period.from}-${period.to}.xlsx`,
  );
}
