// Steps below the top on the Belgian ranking ladder: A = 0, B0 = 1, B2 = 2 ... E6 = 16, F = 17, NG = 18.
export function rankingStep(ranking: string): number | null {
  const r = ranking.trim().toUpperCase();
  if (r === "NG" || r === "NC") return 18;
  if (r.startsWith("A")) return 0;
  if (r.startsWith("F")) return 17;
  const m = r.match(/^([B-E])([0246])$/);
  return m ? (m[1].charCodeAt(0) - 66) * 4 + Number(m[2]) / 2 + 1 : null;
}
