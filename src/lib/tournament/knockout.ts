// Knockout brackets. Ported from the laptop program (tornooiprogramma).

/** Smallest power of two that holds n players. */
export function bracketSize(n: number): number {
  let s = 2;
  while (s < n) s *= 2;
  return s;
}

/** Seed number per slot: seeds 1 and 2 in opposite halves, 1-4 in different quarters, and so on. */
export function seedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const k = order.length * 2;
    order = order.flatMap((s) => [s, k + 1 - s]);
  }
  return order;
}

/** Slots for a knockout from a list sorted strongest first. Empty slots are byes (null). */
export function seededSlots<T>(players: T[]): (T | null)[] {
  const size = bracketSize(players.length);
  return seedOrder(size).map((seed) => players[seed - 1] ?? null);
}

/**
 * Slots for a knockout after a group stage.
 * `qualified` is an array per group: [winner, runner-up, ...] (ids).
 * Group winners are seeded by group number. Runners-up go to the other half
 * of the draw from their own group winner, so they can only meet again in the final.
 */
export function slotsFromGroups(qualified: string[][]): (string | null)[] {
  const winners = qualified.map((q) => q[0]).filter(Boolean);
  const others = qualified.map((q, i) => ({ group: i, ids: q.slice(1).filter(Boolean) }));
  const total = winners.length + others.reduce((n, o) => n + o.ids.length, 0);
  const size = bracketSize(total);
  const order = seedOrder(size);
  const slots: (string | null | undefined)[] = Array(size).fill(undefined);
  const winnerSlot: number[] = [];
  winners.forEach((id, i) => {
    const slot = order.indexOf(i + 1);
    slots[slot] = id;
    winnerSlot[i] = slot;
  });
  // Byes go against the best group winners.
  const byes = size - total;
  for (let i = 0; i < byes; i++) slots[order.indexOf(i + 1) ^ 1] = null;

  const half = size / 2;
  for (const { group, ids } of others) {
    for (const id of ids) {
      const ws = winnerSlot[group];
      const mirror = ws === undefined ? size - 1 : size - 1 - ws;
      const free = slots.map((v, i) => (v === undefined ? i : -1)).filter((i) => i >= 0);
      const otherHalf = free.filter((i) => ws === undefined || (i < half) !== (ws < half));
      const pool = otherHalf.length ? otherHalf : free;
      pool.sort((a, b) => Math.abs(a - mirror) - Math.abs(b - mirror));
      slots[pool[0]] = id;
    }
  }
  return slots.map((v) => (v === undefined ? null : v));
}

/** Round names by the number of players left in that round; 1 = the match for places 3 and 4. */
export function roundName(size: number): string {
  if (size === 1) return "Kleine finale";
  if (size === 2) return "Finale";
  if (size === 4) return "Halve finales";
  if (size === 8) return "Kwartfinales";
  return `Ronde van ${size}`;
}

/**
 * All knockout matches for given first-round slots.
 * Later rounds start empty and fill as winners come through.
 */
export function knockoutMatches<T>(slots: (T | null)[]): { round: number; position: number; player1_id: T | null; player2_id: T | null }[] {
  const out = [];
  for (let round = slots.length; round >= 2; round /= 2) {
    for (let p = 0; p < round / 2; p++) {
      out.push({
        round,
        position: p,
        player1_id: round === slots.length ? slots[2 * p] : null,
        player2_id: round === slots.length ? slots[2 * p + 1] : null,
      });
    }
  }
  return out;
}

/** Where the winner of a match goes next: { round, position, side } or null after the final. */
export function nextMatch(round: number, position: number): { round: number; position: number; side: 1 | 2 } | null {
  if (round <= 2) return null;
  return { round: round / 2, position: Math.floor(position / 2), side: position % 2 === 0 ? 1 : 2 };
}
