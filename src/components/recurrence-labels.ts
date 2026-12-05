import { getTranslations } from "next-intl/server";
import type { RecurrenceLabels } from "@/components/recurrence-picker";

export async function recurrenceLabels(): Promise<RecurrenceLabels> {
  const t = await getTranslations("recurrence");
  return {
    repeat: t("repeat"),
    once: t("once"),
    weekly: t("weekly"),
    biweekly: t("biweekly"),
    until: t("until"),
    skipTitle: t("skipTitle"),
    skipPublic: t("skipPublic"),
    skipSchool: t("skipSchool"),
    skipClosed: t("skipClosed"),
    closedCount: t.raw("closedCount") as string,
    community: t("community"),
    communities: { nl: t("community_nl"), fr: t("community_fr"), de: t("community_de") },
    preview: t.raw("preview") as string,
    previewHelp: t("previewHelp"),
    noHolidays: t("noHolidays"),
    tooMany: t("tooMany"),
  };
}
