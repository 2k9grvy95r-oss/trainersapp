export type FitnessTest = {
  id: string; code: string; name_nl: string; name_fr: string; name_en: string; unit: string; lower_is_better: boolean;
};

export function testName(t: FitnessTest, locale: string) {
  return locale === "fr" ? t.name_fr : locale === "en" ? t.name_en : t.name_nl;
}

/** A test result as people type it: "3,85", "3.85" or "185". Null when it is not a number. */
export function parseResult(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!/^-?\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
  return Number(s);
}
