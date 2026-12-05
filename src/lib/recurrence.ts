// Dates of a recurring training series and which of them fall on a holiday or closed day.
// Pure functions: used by the form (live preview) and checked again on the server.

export type Community = "nl" | "fr" | "de";
export const COMMUNITIES: readonly Community[] = ["nl", "fr", "de"];
export const MAX_SERIES = 60;

export type DayOff = {
  starts_on: string;
  ends_on: string;
  kind: "public" | "school" | "closed";
  community?: string | null; // holidays: all / nl / fr / de
  name: string;
};

export type SkipOptions = {
  skipPublic: boolean;
  skipSchool: boolean;
  skipClosed: boolean;
  community: Community;
};

export type SeriesDate = { date: string; reason: string | null };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: string) => ISO.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Why a date is skipped (the holiday's name), or null.
export function skipReason(date: string, off: DayOff[], o: SkipOptions): string | null {
  for (const d of off) {
    if (date < d.starts_on || date > d.ends_on) continue;
    if (d.kind === "closed" && o.skipClosed) return d.name;
    if (d.kind === "public" && o.skipPublic && (!d.community || d.community === "all" || d.community === o.community)) return d.name;
    if (d.kind === "school" && o.skipSchool && (d.community === "all" || d.community === o.community)) return d.name;
  }
  return null;
}

// Every `everyWeeks` weeks from start up to and including until (at most MAX_SERIES dates).
export function seriesDates(start: string, until: string, everyWeeks: number, off: DayOff[], o: SkipOptions): SeriesDate[] {
  if (!isIsoDate(start)) return [];
  const end = isIsoDate(until) && until >= start ? until : start;
  const step = Math.max(1, Math.min(8, Math.round(everyWeeks))) * 7;
  const out: SeriesDate[] = [];
  for (let d = start; d <= end && out.length < MAX_SERIES; d = addDays(d, step)) {
    out.push({ date: d, reason: skipReason(d, off, o) });
  }
  return out;
}

// Dates posted by the form: valid, unique, sorted, at most MAX_SERIES.
export function cleanDates(values: unknown[]): string[] {
  const set = new Set(values.map(String).filter(isIsoDate));
  return [...set].sort().slice(0, MAX_SERIES);
}
