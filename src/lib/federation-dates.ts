import type { RuleKey } from "./rules.ts";

// The fixed dates of the federation (table federation_date). Texts: notifications.fed.<key>.
export type FederationDate = { key: string; month: number; day: number; wing_code: string | null; rule: RuleKey | null; days_before: number };

/** The next time this day comes, today included: "2027-05-31". */
export function nextDate(d: Pick<FederationDate, "month" | "day">, today: string): string {
  const md = `${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  const year = Number(today.slice(0, 4)) + (md < today.slice(5) ? 1 : 0);
  return `${year}-${md}`;
}
