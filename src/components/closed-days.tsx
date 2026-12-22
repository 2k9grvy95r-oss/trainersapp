import { getFormatter, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { addClosedDay, removeClosedDay } from "@/app/(app)/trainings/recurrence-actions";
import { addDays } from "@/lib/recurrence";
import { brusselsToday } from "@/lib/live";

// Days without training for a group (trainer), club (club manager, head trainer) or
// province (provincial manager). The trainer can skip them when planning a series.
export async function ClosedDays({
  scope,
  scopeId,
  back,
  canEdit,
}: {
  scope: "group" | "club" | "province";
  scopeId: string;
  back: string;
  canEdit: boolean;
}) {
  const t = await getTranslations("closedDays");
  const format = await getFormatter();
  const supabase = await createClient();
  const today = brusselsToday();
  const { data } = await supabase
    .from("closed_day")
    .select("id, starts_on, ends_on, reason")
    .eq(`${scope}_id`, scopeId)
    .gte("ends_on", addDays(today, -30))
    .order("starts_on");
  const rows = data ?? [];
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const hidden = (
    <>
      <input type="hidden" name="scope" value={scope} />
      <input type="hidden" name="scope_id" value={scopeId} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <section className="card flex flex-col gap-3">
      <h2 className="font-semibold">{t("title")}</h2>
      <p className="text-xs text-slate-500">{t(`help_${scope}`)}</p>
      {rows.length ? (
        <ul className="flex flex-col divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{r.starts_on === r.ends_on ? day(r.starts_on) : `${day(r.starts_on)} – ${day(r.ends_on)}`}</span>
                {r.reason && <span className="text-slate-500"> · {r.reason}</span>}
              </span>
              {canEdit && (
                <form action={removeClosedDay} data-confirm>
                  {hidden}
                  <input type="hidden" name="id" value={r.id} />
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-600">{t("none")}</p>
      )}
      {canEdit && (
        <form action={addClosedDay} className="grid gap-2 grid-cols-1 sm:grid-cols-[auto_auto_1fr_auto] sm:items-end">
          {hidden}
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("from")}
            <input name="starts_on" type="date" required className="input" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("to")}
            <input name="ends_on" type="date" className="input" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("reason")}
            <input name="reason" maxLength={120} placeholder={t("reasonPlaceholder")} className="input" />
          </label>
          <button className="btn-primary">{t("add")}</button>
        </form>
      )}
    </section>
  );
}
