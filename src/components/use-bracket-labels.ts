"use client";

import { useTranslations } from "next-intl";
import type { BracketLabels } from "./tournament-bracket";

/** The texts of the knockout bracket, in the language of the page. */
export function useBracketLabels(): BracketLabels {
  const t = useTranslations("tournaments.bracket");
  return {
    winner: t("winner"), toPlay: t("toPlay"), bye: t("bye"), walkover: t("walkover"), swipe: t("swipe"),
    winnerOf: (n) => t("winnerOf", { n }), playing: (n) => t("playing", { n }),
  };
}
