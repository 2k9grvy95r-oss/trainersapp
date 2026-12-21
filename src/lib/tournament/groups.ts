// Group draw, order of play and standings. Ported from the laptop program (tornooiprogramma).
import { byStrength, type Rankable } from "./ranking.ts";

/** Small seeded random generator, so a draw can be repeated with the same seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rand: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Group sizes for n players: groups of `size`, and where it does not divide evenly
 * some groups get one player more (VTTL: "poules van 3, eventueel 4").
 * The bigger groups are the last ones, so the best seeds play fewer matches.
 */
export function groupSizes(n: number, size: number): number[] {
  if (n <= 0) return [];
  let g = Math.floor(n / size);
  if (g === 0 || n % size > g) g = Math.ceil(n / size);
  const base = Math.floor(n / g);
  const extra = n % g;
  return Array.from({ length: g }, (_, i) => base + (i >= g - extra ? 1 : 0));
}

export type Drawable = Rankable & { club_code?: string | null };

/**
 * Draw players into groups.
 * - The strongest g players are the group heads, in order (group 1 gets the best).
 * - Every next tier of g players is drawn at random over the groups,
 *   keeping players of the same club apart where possible.
 * Returns an array of groups, each an array of players in draw position order.
 */
export function drawGroups<P extends Drawable>(players: P[], size: number, seed = 1): P[][] {
  const rand = rng(seed);
  const sorted = [...players].sort(byStrength);
  const sizes = groupSizes(sorted.length, size);
  const g = sizes.length;
  const groups: P[][] = sizes.map(() => []);

  for (let start = 0; start < sorted.length; start += g) {
    const tier = sorted.slice(start, start + g);
    if (start === 0) {
      tier.forEach((p, i) => groups[i].push(p));
      continue;
    }
    let best: { conflicts: number; placed: [number, P][] } | null = null;
    for (let attempt = 0; attempt < 300 && (!best || best.conflicts > 0); attempt++) {
      const order = shuffle(tier, rand);
      const taken = new Set<number>();
      const placed: [number, P][] = [];
      let conflicts = 0;
      for (const p of order) {
        const open = shuffle(
          groups.map((_, i) => i).filter((i) => !taken.has(i) && groups[i].length < sizes[i]),
          rand,
        );
        const clean = open.find((i) => !groups[i].some((q) => q.club_code && q.club_code === p.club_code));
        const pick = clean ?? open[0];
        if (clean === undefined) conflicts++;
        taken.add(pick);
        placed.push([pick, p]);
      }
      if (!best || conflicts < best.conflicts) best = { conflicts, placed };
    }
    for (const [i, p] of best!.placed) groups[i].push(p);
  }
  return groups;
}

/** Order of play in a group as pairs of draw positions (1-based). */
export function roundRobinOrder(n: number): [number, number][] {
  if (n < 2) return [];
  if (n === 2) return [[1, 2]];
  if (n === 3) return [[1, 3], [2, 3], [1, 2]];
  if (n === 4) return [[1, 4], [2, 3], [1, 3], [2, 4], [1, 2], [3, 4]];
  // Circle method for larger groups: position 1 stays, the others rotate.
  const ids = Array.from({ length: n % 2 ? n + 1 : n }, (_, i) => i + 1);
  const m = ids.length;
  const pairs: [number, number][] = [];
  for (let round = 0; round < m - 1; round++) {
    for (let i = 0; i < m / 2; i++) {
      const a = ids[i];
      const b = ids[m - 1 - i];
      if (a <= n && b <= n) pairs.push(a < b ? [a, b] : [b, a]);
    }
    ids.splice(1, 0, ids.pop()!);
  }
  return pairs;
}

export type ScoredMatch = {
  player1_id: string | null;
  player2_id: string | null;
  winner_id: string | null;
  sets: [number, number][];
  walkover: number;
};

export type StandingRow = {
  player_id: string; rank: number; played: number; won: number; lost: number; matchPoints: number;
  gamesWon: number; gamesLost: number; pointsWon: number; pointsLost: number;
};

function emptyRow(id: string): Omit<StandingRow, "rank"> {
  return { player_id: id, played: 0, won: 0, lost: 0, matchPoints: 0, gamesWon: 0, gamesLost: 0, pointsWon: 0, pointsLost: 0 };
}

function tally(ids: string[], matches: ScoredMatch[]) {
  const rows = new Map(ids.map((id) => [id, emptyRow(id)]));
  for (const m of matches) {
    if (!m.winner_id || !m.player1_id || !m.player2_id) continue;
    const a = rows.get(m.player1_id);
    const b = rows.get(m.player2_id);
    if (!a || !b) continue;
    const winner = m.winner_id === m.player1_id ? a : b;
    const loser = winner === a ? b : a;
    winner.played++; loser.played++;
    winner.won++; loser.lost++;
    winner.matchPoints += 2;
    loser.matchPoints += m.walkover ? 0 : 1;
    for (const [s1, s2] of m.sets ?? []) {
      if (s1 > s2) { a.gamesWon++; b.gamesLost++; } else { b.gamesWon++; a.gamesLost++; }
      a.pointsWon += s1; a.pointsLost += s2;
      b.pointsWon += s2; b.pointsLost += s1;
    }
  }
  return rows;
}

const ratio = (w: number, l: number) => (l === 0 ? (w === 0 ? 0 : Infinity) : w / l);

/**
 * Rank a tied subset using only the matches between them (ITTF rule 3.7.5):
 * match points, then games ratio, then points ratio. Whenever the subset splits,
 * each part that is still tied starts over with its own mutual matches.
 */
function rankSubset(ids: string[], matches: ScoredMatch[], drawPos: Map<string, number>, depth = 0): string[] {
  if (ids.length <= 1) return ids;
  const set = new Set(ids);
  const own = matches.filter((m) => m.player1_id && m.player2_id && set.has(m.player1_id) && set.has(m.player2_id));
  const rows = tally(ids, own);
  const keys = [
    (r: Omit<StandingRow, "rank">) => r.matchPoints,
    (r: Omit<StandingRow, "rank">) => ratio(r.gamesWon, r.gamesLost),
    (r: Omit<StandingRow, "rank">) => ratio(r.pointsWon, r.pointsLost),
  ];
  for (const key of keys) {
    const values = new Set(ids.map((id) => key(rows.get(id)!)));
    if (values.size === 1) continue;
    const sorted = [...ids].sort((x, y) => key(rows.get(y)!) - key(rows.get(x)!));
    const out: string[] = [];
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      while (j < sorted.length && key(rows.get(sorted[j])!) === key(rows.get(sorted[i])!)) j++;
      out.push(...(depth < 10 ? rankSubset(sorted.slice(i, j), matches, drawPos, depth + 1) : sorted.slice(i, j)));
      i = j;
    }
    return out;
  }
  return [...ids].sort((x, y) => drawPos.get(x)! - drawPos.get(y)!);
}

/**
 * Group standings. `players` are ids in draw position order, `matches` have
 * player1_id, player2_id, winner_id, sets [[p1, p2], ...] and walkover.
 */
export function standings(players: string[], matches: ScoredMatch[]): StandingRow[] {
  const drawPos = new Map(players.map((id, i) => [id, i]));
  const rows = tally(players, matches);
  const byPoints = [...players].sort((x, y) => rows.get(y)!.matchPoints - rows.get(x)!.matchPoints);
  const order: string[] = [];
  let i = 0;
  while (i < byPoints.length) {
    let j = i;
    while (j < byPoints.length && rows.get(byPoints[j])!.matchPoints === rows.get(byPoints[i])!.matchPoints) j++;
    order.push(...rankSubset(byPoints.slice(i, j), matches, drawPos));
    i = j;
  }
  return order.map((id, k) => ({ rank: k + 1, ...rows.get(id)! }));
}
