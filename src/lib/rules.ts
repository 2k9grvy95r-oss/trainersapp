// The rules of the sport the app checks, and where they stand in the books. The text in own words is in
// messages/*.json (rules.text_<key>); the admin links the document and looks at every rule once a season.
import type { Category, Warning } from "./club.ts";

// `find`: recognises the document in the list of regulations, until the admin chooses one.
export const BOOKS = {
  national: { find: /nationale sportregl/i },
  regional: { find: /landelijke sportregl/i },
  internal: { find: /intern reglement/i },
  cup: { find: /beker van vlaanderen/i },
  handicap: { find: /handicap/i },
  statuses: { find: /soorten statuten/i },
  game: { find: /spelregels/i },
} as const;
export type Book = keyof typeof BOOKS;

// `page`: in the edition 2026-2027; the admin can give another page when a new edition comes out.
export const RULES = [
  { key: "place", book: "national", article: "C.22.1.1", page: 46 },
  { key: "placeOthers", book: "national", article: "C.22.2.1", page: 47 },
  { key: "higher", book: "national", article: "C.22.1.4", page: 47 },
  { key: "higherOthers", book: "national", article: "C.22.2.3 – C.22.2.4", page: 47 },
  { key: "order", book: "national", article: "C.22.3.1", page: 47 },
  { key: "noIndex", book: "national", article: "C.21", page: 44 },
  { key: "tooFew", book: "national", article: "C.25.6", page: 48 },
  { key: "tooFewOthers", book: "national", article: "C.25.7", page: 48 },
  { key: "dual", book: "national", article: "C.18.7.3", page: 43 },
  { key: "bye", book: "national", article: "C.33.3.1 – C.36.2", page: 55 },
  { key: "matchOrder", book: "national", article: "C.6.4.2 – C.6.5.2", page: 32 },
  { key: "umpires", book: "national", article: "C.28", page: 51 },
  { key: "recreational", book: "internal", article: "9.2.1.1", page: 44 },
  { key: "reserveLimit", book: "internal", article: "9.2.1.1", page: 44 },
  { key: "cupSquad", book: "cup", article: "2", page: 1 },
  { key: "handicap", book: "handicap", article: "", page: 1 },
  { key: "enrolSeries", book: "national", article: "E.15.4 – E.15.6", page: 73 },
  { key: "enrolUntil", book: "national", article: "E.15.3", page: 73 },
  { key: "enrolRoom", book: "national", article: "E.11", page: 71 },
  { key: "clubmates", book: "national", article: "E.13.5", page: 71 },
  { key: "seasonRanking", book: "national", article: "H.4.2", page: 89 },
  { key: "fees", book: "statuses", article: "", page: 1 },
  { key: "ages", book: "national", article: "A.2.3", page: 9 },
  { key: "doublesSeries", book: "national", article: "E.15.7 – D.14.3.1", page: 73 },
  { key: "strengthList", book: "national", article: "C.21.12", page: 45 },
  { key: "cupBelgium", book: "national", article: "G.5.2", page: 85 },
  { key: "teamsUntil", book: "regional", article: "C.4.24.2", page: 4 },
  { key: "transferPeriod", book: "internal", article: "11.3.1.1 – 11.3.1.2", page: 70 },
  { key: "individualStatus", book: "internal", article: "9.9.2.2.2", page: 50 },
  { key: "clubDuties", book: "internal", article: "8.4", page: 38 },
  { key: "service", book: "game", article: "2.13", page: 9 },
  { key: "timeout", book: "game", article: "3.4.4.2", page: 18 },
] as const satisfies readonly { key: string; book: Book; article: string; page: number }[];
export type RuleKey = (typeof RULES)[number]["key"];

/** The rule behind a red warning in the lineup, null for a remark. Women, veterans and youth have their own articles. */
export function ruleOfWarning(kind: Warning["kind"], category: Category): RuleKey | null {
  const men = category === "men";
  if (kind === "place") return men ? "place" : "placeOthers";
  if (kind === "higher") return men ? "higher" : "higherOthers";
  if (kind === "tooFew") return men ? "tooFew" : "tooFewOthers";
  if (kind === "cupOther") return "cupSquad";
  return RULES.find((r) => r.key === kind)?.key ?? null;
}

type Source = { key: string; document_id: string | null; page: number | null; checked_season: number | null };
type Doc = { id: string; title: string };

/** The document of a book: chosen by the admin, or else recognised by its title. */
export function bookDocument(book: Book, sources: Source[], docs: Doc[]): Doc | null {
  const chosen = sources.find((s) => s.key === `book_${book}`)?.document_id;
  return docs.find((d) => d.id === chosen) ?? docs.find((d) => BOOKS[book].find.test(d.title.replace(/_/g, " "))) ?? null;
}

/** 2026 for the season 2026-2027: a new season starts on 1 July. */
export const ruleSeason = (today: string) => Number(today.slice(0, 4)) - (today.slice(5) < "07-01" ? 1 : 0);
