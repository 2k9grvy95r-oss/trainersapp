// Who plays whom, and who umpires, in one interclub or cup match, as on the official match sheet.
import type { Category } from "./club.ts";

export type OrderKind = "men" | "three" | "super" | "cupBelgium" | "cupHandicap";
export type Side = "home" | "away";
/** `double`: any two players of both teams. `umpire`: position of the player who is free. */
export type OrderedMatch = { n: number; home: number; away: number; double: boolean; umpire: { side: Side; position: number } | null };

const pairs = (text: string) => text.split(" ").map((x) => (x === "double" ? null : (x.split("-").map(Number) as [number, number])));

// C.6.4.2, C.6.5.2, the Superdivisie, G.6.4 (A, B, C = 1, 2, 3 and X, Y, Z = 1, 2, 3) and the Beker van Vlaanderen, art. 2.
const ORDER: Record<OrderKind, ([number, number] | null)[]> = {
  men: pairs("4-2 3-1 2-4 1-3 4-1 3-2 2-3 1-4 4-3 3-4 2-1 1-2 4-4 3-3 2-2 1-1"),
  three: pairs("3-2 2-1 1-3 3-1 2-3 1-2 double 3-3 2-2 1-1"),
  super: pairs("1-2 2-1 3-3 1-1 3-2 2-3"),
  cupBelgium: pairs("1-2 2-1 3-3 double 1-1 3-2 2-3"),
  cupHandicap: pairs("3-2 2-1 1-3 3-1 2-3 1-2 3-3 2-2 1-1"),
};

// C.28.6: the umpires of a match of 16 games, when no official umpire was sent.
const MEN_UMPIRES = "h1 a3 h4 a2 h2 a4 h3 a1 a2 h1 h4 a3 h2 a1 h3 a4".split(" ")
  .map((x) => ({ side: (x[0] === "h" ? "home" : "away") as Side, position: Number(x[1]) }));

/** The way of playing of a match; null when only the province knows it: the leisure competition, and men with
 * another number of players than four (C.6.4.4). */
export function orderKind(m: { category: Category; division: string | null; size?: number }): OrderKind | null {
  if (m.category === "leisure") return null;
  if (m.category === "cup") return /belgi/i.test(m.division ?? "") ? "cupBelgium" : "cupHandicap";
  if (/super/i.test(m.division ?? "")) return "super";
  if (m.category !== "men") return "three";
  return (m.size ?? 4) === 4 ? "men" : null;
}

/** Games a team has to win before the match stops; null when every game is played. */
export const winsNeeded = (kind: OrderKind) => (kind === "cupBelgium" ? 4 : kind === "cupHandicap" ? 5 : null);

export function matchOrder(kind: OrderKind): OrderedMatch[] {
  const list = ORDER[kind];
  const used = new Map<string, number>();
  return list.map((pair, i) => {
    const base = { n: i + 1, home: pair?.[0] ?? 0, away: pair?.[1] ?? 0, double: !pair };
    if (kind === "men") return { ...base, umpire: MEN_UMPIRES[i] };
    if (!pair) return { ...base, umpire: null };
    // C.28.1 and C.28.4: both teams as many umpires, and rather somebody who does not play the next game.
    const side: Side = list.slice(0, i).filter(Boolean).length % 2 ? "away" : "home";
    const k = side === "home" ? 0 : 1;
    const free = [1, 2, 3].filter((p) => p !== pair[k])
      .sort((a, b) => Number(list[i + 1]?.[k] === a) - Number(list[i + 1]?.[k] === b) || (used.get(`${side}${a}`) ?? 0) - (used.get(`${side}${b}`) ?? 0));
    used.set(`${side}${free[0]}`, (used.get(`${side}${free[0]}`) ?? 0) + 1);
    return { ...base, umpire: { side, position: free[0] } };
  });
}
