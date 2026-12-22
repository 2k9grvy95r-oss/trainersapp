// VTTL rankings, strongest first. Ported from the laptop program (tornooiprogramma).
// VTTL rankings from strongest to weakest. NC and NG both mean "not ranked".
const ORDER = [
  'A', 'B0', 'B2', 'B4', 'B6', 'C0', 'C2', 'C4', 'C6',
  'D0', 'D2', 'D4', 'D6', 'E0', 'E2', 'E4', 'E6', 'NG',
];

/** Lower number = stronger player. Unknown rankings come last. */
export function rankingValue(ranking: string | null | undefined): number {
  const r = String(ranking ?? '').trim().toUpperCase();
  if (r === 'NC') return ORDER.indexOf('NG');
  if (r.startsWith('A')) return 0; // A-players carry a number (A12); all count as A here
  const i = ORDER.indexOf(r);
  return i === -1 ? ORDER.length : i;
}

/** Number of an A-player on the Belgian list (A12 = 12): the rules seed an A series by it (E.13.4). */
function aNumber(ranking: string | null | undefined): number {
  const m = String(ranking ?? '').trim().toUpperCase().match(/^A[A-Z]?\s*(\d+)$/);
  return m ? Number(m[1]) : 999;
}

/** Sort players strongest first; ties keep a stable order by member number. */
export type Rankable = {
  ranking?: string | null; member_id?: string | null; seed_hint?: number;
  /** Doubles: the strength of the pair (pairStrength), instead of one ranking. */
  strength?: number;
};

export function byStrength(a: Rankable, b: Rankable): number {
  if (a.strength !== undefined && b.strength !== undefined) return a.strength - b.strength || (a.seed_hint ?? 0) - (b.seed_hint ?? 0);
  return rankingValue(a.ranking) - rankingValue(b.ranking)
    || (rankingValue(a.ranking) === 0 ? aNumber(a.ranking) - aNumber(b.ranking) : 0)
    || (a.seed_hint ?? 0) - (b.seed_hint ?? 0)
    || String(a.member_id ?? '').localeCompare(String(b.member_id ?? ''));
}
