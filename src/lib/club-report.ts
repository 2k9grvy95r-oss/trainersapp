// Shape of public.club_report, shared by the page and the Excel export.
export type ClubReport = {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  totals: { players: number; groups: number; given: number; cancelled: number; attendance_now: number | null; attendance_before: number | null };
  groups: { id: string; name: string; players: number; given: number; cancelled: number; attendance: number | null; avg: number | null; trainers: string | null }[];
  trainers: { id: string; name: string; given: number; cancelled: number; groups: number; evaluated: number; rated: number; attendance: number | null; avg: number | null }[];
  players: { id: string; name: string; birth_year: number | null; ranking: string | null; total: number; attended: number; pct: number | null; avg: number | null; played: number; won: number }[];
};

export const EXPORT_PARTS = ["groups", "trainers", "players"] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

// Semicolon-separated with a BOM: opens straight in Excel with Belgian/Dutch settings.
export function toCsv(rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}
