import { getTranslations } from "next-intl/server";
import { PERIODS, type Period } from "@/lib/period";

// The period picker shown on every report; extra hidden fields keep other choices (e.g. the club).
export async function PeriodForm({ period, hidden = {} }: { period: Period; hidden?: Record<string, string> }) {
  const t = await getTranslations("report");
  return (
    <form method="get" className="card flex flex-wrap items-end gap-2 print:hidden">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="flex flex-col text-xs text-slate-600">
        {t("period")}
        <select name="p" defaultValue={period.key} className="input">
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {t(`periods.${p}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col text-xs text-slate-600">
        {t("from")}
        <input type="date" name="from" defaultValue={period.from} className="input" />
      </label>
      <label className="flex flex-col text-xs text-slate-600">
        {t("to")}
        <input type="date" name="to" defaultValue={period.to} className="input" />
      </label>
      <button className="btn-secondary">{t("show")}</button>
    </form>
  );
}
