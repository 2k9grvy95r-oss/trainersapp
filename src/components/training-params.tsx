import { getLocale, getTranslations } from "next-intl/server";
import { AGE_CATEGORIES, EQUIPMENT } from "@/lib/trainings";
import { PERIODS } from "@/lib/guide";

type Theme = { id: string; name_nl: string; name_fr: string | null; name_en: string | null };
type Values = {
  period?: string | null;
  level?: number | null;
  age_category?: string | null;
  table_count?: number | null;
  player_count?: number | null;
  theme_id?: string | null;
  equipment?: string[];
  lesson_goal?: string | null;
  sub_goal?: string | null;
};

// The parameters of a training, shared by "new" and the editor. With fold, everything after the
// lesson goal sits behind one "More details" line, so "new training" fits on a phone screen.
export async function TrainingParams({ themes, values = {}, fold = false }: { themes: Theme[]; values?: Values; fold?: boolean }) {
  const t = await getTranslations("trainings");
  const te = await getTranslations("trainingEnums");
  const locale = await getLocale();
  const themeName = (th: Theme) => (locale === "fr" ? th.name_fr : locale === "en" ? th.name_en : null) ?? th.name_nl;
  const label = "flex flex-col gap-1 text-sm font-medium";
  const more = (
    <>
      <label className={`${label} sm:col-span-2`}>
        {t("subGoal")}
        <input name="sub_goal" defaultValue={values.sub_goal ?? ""} className="input" />
      </label>
      <label className={`${label} sm:col-span-2`}>
        {t("period")}
        <select name="period" defaultValue={values.period ?? ""} className="input">
          <option value="">{t("none")}</option>
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {te(`period.${p}`)}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-slate-500">{t("periodHelp")}</span>
      </label>
      <label className={label}>
        {t("level")}
        <select name="level" defaultValue={values.level ?? ""} className="input">
          <option value="">{t("none")}</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {"★".repeat(n)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("ageCategory")}
        <select name="age_category" defaultValue={values.age_category ?? ""} className="input">
          <option value="">{t("none")}</option>
          {AGE_CATEGORIES.map((a) => (
            <option key={a} value={a}>
              {te(`ageCategory.${a}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("tables")}
        <input name="table_count" type="number" min={1} max={30} defaultValue={values.table_count ?? ""} className="input" />
      </label>
      <label className={label}>
        {t("players")}
        <input name="player_count" type="number" min={1} max={100} defaultValue={values.player_count ?? ""} className="input" />
      </label>
      <label className={label}>
        {t("theme")}
        <select name="theme_id" defaultValue={values.theme_id ?? ""} className="input">
          <option value="">{t("none")}</option>
          {themes.map((th) => (
            <option key={th.id} value={th.id}>
              {themeName(th)}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="font-medium">{t("equipment")}</legend>
        {EQUIPMENT.map((e) => (
          <label key={e} className="flex items-center gap-2">
            <input type="checkbox" name="equipment" value={e} defaultChecked={values.equipment?.includes(e)} />
            {te(`equipment.${e}`)}
          </label>
        ))}
      </fieldset>
    </>
  );
  return (
    <>
      <label className={`${label} sm:col-span-2`}>
        {t("lessonGoal")}
        <input name="lesson_goal" defaultValue={values.lesson_goal ?? ""} className="input" />
      </label>
      {fold ? (
        <details className="group rounded-2xl border border-slate-200 px-3 py-2 sm:col-span-2">
          <summary className="cursor-pointer text-sm font-semibold text-brand">{t("moreDetails")}</summary>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">{more}</div>
        </details>
      ) : (
        more
      )}
    </>
  );
}
