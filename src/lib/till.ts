// Counting the till: the coins and notes, in cents. 1 and 2 cent are not used for cash in Belgium.
// The same list is checked by public.add_till_count in the database.
export const DENOMINATIONS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5] as const;

/** The total of a count: {"1000": 3} = 30 euro. Anything that is not a whole number counts as nothing. */
export function countTill(counts: Record<string, number>): number {
  return DENOMINATIONS.reduce((sum, d) => {
    const n = counts[d] ?? 0;
    return sum + (Number.isInteger(n) && n > 0 ? d * n : 0);
  }, 0);
}
