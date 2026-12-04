// Countries for foreign opponents and tournaments. Names come from the browser/server
// (Intl.DisplayNames) in the user's language, so they need no translation rows.
export const COUNTRIES = [
  "NL", "FR", "DE", "LU", "GB", "IE", "ES", "PT", "IT", "CH", "AT", "CZ", "SK", "PL", "HU", "SI", "HR", "RS",
  "RO", "BG", "GR", "TR", "DK", "SE", "NO", "FI", "EE", "LV", "LT", "UA", "SR", "US", "CA", "BR", "CN", "JP",
  "KR", "TW", "HK", "SG", "IN", "EG", "NG", "AU",
] as const;

export function flag(code: string | null | undefined) {
  if (!code || !/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

export function countryName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

// Sorted by name in the user's language, Belgium's neighbours first.
export function countryOptions(locale: string) {
  const first = ["NL", "FR", "DE", "LU"];
  const rest = COUNTRIES.filter((c) => !first.includes(c)).sort((a, b) => countryName(a, locale).localeCompare(countryName(b, locale), locale));
  return [...first, ...rest].map((code) => ({ code, name: countryName(code, locale) }));
}

export const EVENT_LEVELS = ["regional", "national", "international", "ittf_wtt"] as const;

// Statistics group foreign opponents as "🌍 FR": show the flag instead.
export function rankingGroupLabel(ranking: string) {
  const m = /^🌍 ([A-Z]{2})$/.exec(ranking);
  return m ? `${flag(m[1])} ${m[1]}` : ranking;
}
