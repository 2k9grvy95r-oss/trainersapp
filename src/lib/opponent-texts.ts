// Texts of the opponent picker (client component).
export function pickerTexts(t: (k: string) => string, tp: (k: string) => string) {
  return {
    opponent: t("opponent"),
    search: tp("search"),
    change: tp("change"),
    newForeign: tp("newForeign"),
    name: tp("name"),
    country: t("country"),
    club: tp("club"),
    ranking: tp("ranking"),
    rankingHelp: tp("rankingHelp"),
    rankingBe: tp("rankingBe"),
    rankingBeHelp: tp("rankingBeHelp"),
    freeText: tp("freeText"),
    noHits: tp("noHits"),
  };
}
