// Statuses of members as the VTTL knows them (Intern Reglement 9.2.1.1), and the age category of a
// player (sport regulations A.2.3). Both decide who may play what, and what the federation charges.

export const MEMBERSHIPS = ["competition", "leisure", "reserve", "recreational"] as const;
export type Membership = (typeof MEMBERSHIPS)[number];

/** A "recreant-reserve" may play this many interclub matches in a season. */
export const RESERVE_MATCHES = 3;

export const AGE_CATEGORIES = [
  "benjamin", "preminiem", "miniem", "cadet", "junior", "u19", "senior", "v40", "v50", "v60", "v65", "v70", "v75", "v80", "v85",
] as const;
export type AgeCategory = (typeof AGE_CATEGORIES)[number];

// Oldest age per category, reached in the calendar year in which the season starts.
const LIMITS: [number, AgeCategory][] = [
  [8, "benjamin"], [10, "preminiem"], [12, "miniem"], [14, "cadet"], [17, "junior"], [19, "u19"], [39, "senior"],
  [49, "v40"], [59, "v50"], [64, "v60"], [69, "v65"], [74, "v70"], [79, "v75"], [84, "v80"],
];

/** Category for the season that starts in `seasonYear` (2026 = 2026-2027). Only the year of birth counts. */
export function ageCategory(birthDate: string | null | undefined, seasonYear: number): AgeCategory | null {
  const year = Number((birthDate ?? "").slice(0, 4));
  if (!year) return null;
  const age = seasonYear - year;
  return LIMITS.find(([max]) => age <= max)?.[1] ?? "v85";
}

/** What the VTTL charges the club per member, in cents, season 2026-2027 ("Soorten statuten VTTL"). */
export const VTTL_FEE_SEASON = "2026-2027";
export function vttlFee(status: Membership | null, age: AgeCategory | null): number | null {
  if (!status) return null;
  if (status === "recreational") return 600;
  if (status === "reserve") return 2400;
  if (status === "leisure") return 5100;
  if (age === "benjamin") return 1200;
  return age === "preminiem" || age === "miniem" || age === "cadet" ? 2100 : 5100;
}
