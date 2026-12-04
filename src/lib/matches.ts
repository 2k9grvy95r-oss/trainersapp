export const MATCH_ASPECTS = ["technique", "tactics", "physical", "mental", "behaviour"] as const;
// Per match the coach can also give one overall score (one tap on the event page).
export const MATCH_RATING_ASPECTS = ["overall", ...MATCH_ASPECTS] as const;
// Interclub comes from TabT; the coach adds tournaments and matches abroad by hand.
export const EVENT_KINDS = ["tournament", "abroad"] as const;
