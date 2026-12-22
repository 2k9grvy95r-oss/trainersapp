// Amounts as people type them: "12,50", "12.50", "1.250", "1.250,50", "1 250,50", "€ 40".
// A dot or comma followed by groups of exactly three digits is a thousands separator, so
// "1.250" is twelve hundred and fifty euro and never € 1,25.

/** The amount in cents, or NaN when it is empty or not an amount. */
export function parseCents(raw: string): number {
  let s = raw.replace(/[\s\u00a0\u202f€]/g, "");
  if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return NaN;
  const comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    // Both used: the last one is the decimal sign, the other one separates thousands.
    const [dec, sep] = comma > dot ? [",", "."] : [".", ","];
    s = s.split(sep).join("").replace(dec, ".");
  } else if (/^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, "");
  } else {
    s = s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** Cents as the text for an input field: 125050 -> "1250,50". */
export function centsInput(cents: number | null | undefined): string {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}
