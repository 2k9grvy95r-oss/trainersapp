// Period picker shared by all reports. A season runs from 1 July to 30 June (Nico, 2026-12-04).
export const PERIODS = ["week", "month", "season", "prevSeason", "custom"] as const;
export type PeriodKey = (typeof PERIODS)[number];
export type Period = { key: PeriodKey; from: string; to: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export function seasonStart(today: Date) {
  const y = today.getUTCMonth() >= 6 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  return new Date(Date.UTC(y, 6, 1));
}

export function readPeriod(sp: Record<string, string | string[] | undefined>, now = new Date()): Period {
  // Today in Belgium: after midnight the server (UTC) is still on the day before.
  const today = new Date(`${now.toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" })}T00:00:00Z`);
  const key = (PERIODS as readonly string[]).includes(String(sp.p)) ? (sp.p as PeriodKey) : "season";
  if (key === "week") {
    const monday = new Date(today);
    monday.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7));
    return { key, from: iso(monday), to: iso(today) };
  }
  if (key === "month") return { key, from: iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))), to: iso(today) };
  if (key === "prevSeason") {
    const start = seasonStart(today);
    const prev = new Date(Date.UTC(start.getUTCFullYear() - 1, 6, 1));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() - 1);
    return { key, from: iso(prev), to: iso(end) };
  }
  if (key === "custom" && isDate(sp.from) && isDate(sp.to) && sp.from <= sp.to) return { key, from: sp.from, to: sp.to };
  return { key: "season", from: iso(seasonStart(today)), to: iso(today) };
}
