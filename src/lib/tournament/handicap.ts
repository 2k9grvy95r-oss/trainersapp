// Points given at the start of each set in a handicap match: the official "Handicaptabel" of the KBTTB
// (Heren and Dames). Used for handicap series of a tournament and for cup matches.
// The tables follow one pattern: every step in ranking counts for half a point with the men and for
// two thirds of a point with the women, rounded up (handicap.test.ts checks this against the printed tables).

const MEN = ["A", "B0", "B2", "B4", "B6", "C0", "C2", "C4", "C6", "D0", "D2", "D4", "D6", "E0", "E2", "E4", "E6", "NG"];
const WOMEN = MEN.filter((r) => !r.startsWith("E"));

/** Rankings to choose from, strongest first. */
export const handicapRankings = (women: boolean) => (women ? WOMEN : MEN);

function step(ranking: string | null | undefined, list: string[]) {
  const r = String(ranking ?? "").trim().toUpperCase();
  if (r.startsWith("A")) return 0; // A-players carry a number (A12)
  const i = list.indexOf(r);
  return i === -1 ? list.length - 1 : i; // NG, NC, unknown, or an E ranking on the women's list
}

/**
 * Strength of a doubles pair for the draw, lower = stronger (D.14.3.1): the points both players would give to
 * an unranked player, added up. With the same sum the pair with the best ranked player goes first (D.14.3.2).
 */
export function pairStrength(ranking1: string | null | undefined, ranking2: string | null | undefined, women: boolean): number {
  const list = handicapRankings(women);
  const gives = (r: string | null | undefined) => handicapStart(r, "NG", women)[1];
  return (2 * list.length - gives(ranking1) - gives(ranking2)) * 100 + Math.min(step(ranking1, list), step(ranking2, list));
}

/** Points on the board of player 1 and player 2 before each set. The strongest always starts at 0. */
export function handicapStart(ranking1: string | null | undefined, ranking2: string | null | undefined, women: boolean): [number, number] {
  const list = handicapRankings(women);
  const diff = step(ranking1, list) - step(ranking2, list);
  const points = Math.ceil((Math.abs(diff) * (women ? 2 : 1.5)) / 3);
  return diff > 0 ? [points, 0] : [0, points];
}
