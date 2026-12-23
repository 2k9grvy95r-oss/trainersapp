// Ranking over several tournaments of a season, like the "regelmatigheidscriterium" (sport regulations H.4):
// points per final place, and the best results of a player are added up.
import { finalPlaces, entryName, personKey, persons, type State } from "./engine.ts";

// H.4.2: points for place 1, 2, 3-4, 5-8, 9-16 and 17-32, by the number of players in the series.
const TABLE: [number, number[]][] = [
  [32, [72, 60, 48, 36, 24, 12]],
  [16, [60, 48, 36, 24, 12, 9]],
  [8, [48, 36, 24, 12]],
  [4, [36, 24, 12, 9]],
  [0, [24, 12, 9, 6]],
];

/** Points for a final place. `own` = the organiser's own points for place 1, 2, 3 ... instead of the table. */
export function placePoints(place: number, players: number, women = false, own?: number[] | null): number {
  if (own?.length) return own[place - 1] ?? 0;
  // The women's table has the same rows, for half the number of players.
  const row = TABLE.find(([min]) => players >= (women && min > 4 ? min / 2 : min))![1];
  return row[place <= 2 ? place - 1 : Math.ceil(Math.log2(place))] ?? 0;
}

export type RankingRow = {
  place: number; name: string; club: string | null; member_id: string | null; points: number;
  /** Points per tournament id; only the best ones count in `points`. */
  results: Record<string, { place: number; points: number }>;
};
export type RankingTable = { series: string; rows: RankingRow[] };

/** One table per series name (or one for everybody), strongest first. Only finished series count. */
export function seasonRanking(states: State[], options: { best: number; perSeries: boolean; points?: number[] | null }): RankingTable[] {
  const tables = new Map<string, { series: string; people: Map<string, RankingRow> }>();
  for (const s of states) {
    for (const ser of s.series) {
      const places = finalPlaces(s, ser.id);
      // Doubles give points in their own series, to both players, not in a ranking of everybody together.
      if (!places.size || (ser.doubles && !options.perSeries)) continue;
      const key = options.perSeries ? ser.name.trim().toLowerCase() : "";
      if (!tables.has(key)) tables.set(key, { series: options.perSeries ? ser.name.trim() : "", people: new Map() });
      const people = tables.get(key)!.people;
      for (const p of s.entries.filter((e) => e.series_id === ser.id && places.has(e.id)).flatMap(persons)) {
        const who = personKey(p);
        const row = people.get(who) ?? { place: 0, name: entryName(p) ?? "", club: p.club_name, member_id: p.member_id, points: 0, results: {} };
        const place = places.get(p.id)!;
        const points = placePoints(place, places.size, ser.gender === "D", options.points);
        // Two series in one tournament (all series together): the best one.
        if (!row.results[s.tournament.id] || points > row.results[s.tournament.id].points) row.results[s.tournament.id] = { place, points };
        people.set(who, row);
      }
    }
  }
  return [...tables.values()].map(({ series, people }) => {
    const rows = [...people.values()].map((r) => ({
      ...r, points: Object.values(r.results).map((x) => x.points).sort((a, b) => b - a).slice(0, options.best).reduce((a, b) => a + b, 0),
    })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    rows.forEach((r, i) => (r.place = i && rows[i - 1].points === r.points ? rows[i - 1].place : i + 1));
    return { series, rows };
  }).sort((a, b) => a.series.localeCompare(b.series));
}
