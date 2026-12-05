import type { createClient } from "@/lib/supabase/server";
import { addDays, type DayOff } from "@/lib/recurrence";
import { brusselsToday } from "@/lib/live";

type Client = Awaited<ReturnType<typeof createClient>>;
type Row = { starts_on: string; ends_on: string; kind: "public" | "school"; community: string; name_nl: string; name_fr: string | null; name_en: string | null };

// Holidays from a month ago up to two years ahead, with the name in the user's language.
export async function loadHolidays(supabase: Client, locale: string): Promise<DayOff[]> {
  const today = brusselsToday();
  const { data } = await supabase
    .from("holiday")
    .select("starts_on, ends_on, kind, community, name_nl, name_fr, name_en")
    .gte("ends_on", addDays(today, -31))
    .lte("starts_on", addDays(today, 730))
    .order("starts_on");
  return ((data ?? []) as Row[]).map((h) => ({
    starts_on: h.starts_on,
    ends_on: h.ends_on,
    kind: h.kind,
    community: h.community,
    name: (locale === "fr" ? h.name_fr : locale === "en" ? h.name_en : null) || h.name_nl,
  }));
}

// Public holidays and school holidays of Belgium from openholidaysapi.org (free, no key),
// from 1 September of last year up to two years ahead (the API allows at most 3 years).
export function holidayRange(now = new Date()) {
  const y = now.getUTCFullYear() - 1;
  const from = `${y}-09-01`;
  const to = `${y + 3}-08-31`;
  return { from, to };
}

export async function fetchBelgianHolidays(now = new Date()) {
  const { from, to } = holidayRange(now);
  const get = async (kind: "PublicHolidays" | "SchoolHolidays") => {
    const url = `https://openholidaysapi.org/${kind}?countryIsoCode=BE&validFrom=${from}&validTo=${to}`;
    const res = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
    if (!res.ok) throw new Error(`${kind}: HTTP ${res.status}`);
    return (await res.json()) as unknown[];
  };
  const [pub, school] = await Promise.all([get("PublicHolidays"), get("SchoolHolidays")]);
  return { from, to, pub, school };
}

// Default end of a series: the end of the current season (else three months ahead).
export async function seriesDefaultUntil(supabase: Client) {
  const { data } = await supabase.from("season").select("ends_on").eq("is_current", true).maybeSingle();
  const today = brusselsToday();
  return data?.ends_on && data.ends_on > today ? (data.ends_on as string) : addDays(today, 91);
}
