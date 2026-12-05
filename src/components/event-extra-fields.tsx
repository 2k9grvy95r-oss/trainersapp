import { getLocale, getTranslations } from "next-intl/server";
import { countryOptions, EVENT_LEVELS, flag } from "@/lib/countries";

// Country, level and age category of a tournament (new and edit form).
export async function EventExtraFields({ value }: { value?: { country: string | null; level: string | null; age_category: string | null } }) {
  const t = await getTranslations("matches");
  const locale = await getLocale();
  const label = "flex flex-col gap-1 text-sm font-medium";
  return (
    <>
      <label className={label}>
        {t("country")}
        <select name="country" defaultValue={value?.country ?? ""} className="input">
          <option value="">{flag("BE")} {t("belgium")}</option>
          {countryOptions(locale).map((c) => (
            <option key={c.code} value={c.code}>
              {flag(c.code)} {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("levelLabel")}
        <select name="level" defaultValue={value?.level ?? ""} className="input">
          <option value="">–</option>
          {EVENT_LEVELS.map((l) => (
            <option key={l} value={l}>
              {t(`level.${l}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("ageCategory")}
        <input name="age_category" defaultValue={value?.age_category ?? ""} placeholder={t("ageCategoryPlaceholder")} maxLength={40} className="input" />
      </label>
    </>
  );
}
