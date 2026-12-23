// Start day and time of the series. The VTTL webservice does not give them (GetTournaments only has the
// dates of the whole tournament), but the page "Reeksen" of the tournament on competitie.vttl.be does.
// The organiser copies that table and pastes it in the app.

/** The page with day and start time per series on the VTTL site. */
export const vttlSeriesUrl = (tabtId: number) => `https://competitie.vttl.be/index.php?menu=7&viewseries=1&t_id=${tabtId}`;

const wallClock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels", dateStyle: "short", timeStyle: "medium" });

/** Belgian day and time ("2026-12-19T10:00") as a moment, wherever this runs (the server runs in UTC). Null when it is no date. */
export function brusselsIso(local: string): string | null {
  const m = local.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const asUtc = new Date(`${m[1]}T${m[2]}:00Z`);
  // JavaScript turns 31 February into 3 March: refuse that.
  if (Number.isNaN(asUtc.getTime()) || asUtc.toISOString().slice(0, 16) !== `${m[1]}T${m[2]}`) return null;
  const offset = (at: Date) => new Date(`${wallClock.format(at).replace(" ", "T")}Z`).getTime() - at.getTime();
  // Twice, for the days on which the clock changes.
  const first = new Date(asUtc.getTime() - offset(asUtc));
  return new Date(asUtc.getTime() - offset(first)).toISOString();
}

export type PastedTime = { start: string; rest: string };

/** Rows "19/12/2026 10:00 NG-E0 18" of the pasted table; the cells may be separated by tabs, spaces or new lines. */
export function parsePastedTimes(text: string): PastedTime[] {
  const rows: PastedTime[] = [];
  for (const chunk of text.split(/(?=(?<!\d)\d{1,2}\/\d{1,2}\/\d{4})/)) {
    const m = chunk.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s+([\s\S]+)$/);
    if (!m) continue;
    const [, d, mo, y, h, min, rest] = m;
    if (Number(h) === 0 && min === "00") continue; // not filled in on the VTTL site
    const start = brusselsIso(`${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${min}`);
    if (start) rows.push({ start, rest: tidy(rest) });
  }
  return rows;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Start per series id. After the name comes the number of entries; series that share a name are left out. */
export function matchTimes(rows: PastedTime[], series: { id: string; name: string }[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const s of series) {
    const name = tidy(s.name);
    if (!name || series.filter((x) => tidy(x.name) === name).length > 1) continue;
    const hits = rows.filter((r) => r.rest === name || (r.rest.startsWith(`${name} `) && /^\d+(\s|$)/.test(r.rest.slice(name.length + 1))));
    if (hits.length === 1) found.set(s.id, hits[0].start);
  }
  return found;
}
