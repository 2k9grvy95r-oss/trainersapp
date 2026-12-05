import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TrainingParams } from "@/components/training-params";
import { TrainingTrainers } from "@/components/training-trainers";
import { RecurrencePicker } from "@/components/recurrence-picker";
import { recurrenceLabels } from "@/components/recurrence-labels";
import { loadHolidays, seriesDefaultUntil } from "@/lib/holidays";
import { createTraining } from "../actions";
import { brusselsToday } from "@/lib/live";

type Group = { id: string; name: string; owner_name: string; player_count: number };
type Template = { id: string; name: string; duration_min: number; owner_id: string | null; code: string | null };

export default async function NewTrainingPage({ searchParams }: PageProps<"/trainings/new">) {
  const sp = await searchParams;
  const t = await getTranslations("trainings");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const [{ data: groups }, { data: templates }, { data: themes }, { data: me }] = await Promise.all([
    supabase.rpc("my_plannable_groups"),
    supabase.from("template").select("id, name, duration_min, owner_id, code").order("name"),
    supabase.from("theme").select("id, name_nl, name_fr, name_en").order("name_nl"),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  const [holidays, defaultUntil, recLabels] = await Promise.all([
    loadHolidays(supabase, locale),
    seriesDefaultUntil(supabase),
    recurrenceLabels(),
  ]);
  const groupList = (groups ?? []) as Group[];
  const all = (templates ?? []) as Template[];
  const own = all.filter((tp) => tp.owner_id === user!.id);
  const standard = all.filter((tp) => tp.owner_id !== user!.id);
  const defaultTemplate = all.find((tp) => tp.code === "default_60")?.id ?? "";
  const preGroup = typeof sp.group === "string" ? sp.group : "";
  const label = "flex flex-col gap-1 text-sm font-medium";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/trainings" className="text-sm text-brand hover:underline">
          ← {t("back")}
        </Link>
        <h1 className="page-title">{t("new")}</h1>
      </div>
      <Flash msg={sp.msg} />
      {!groupList.length ? (
        <p className="card text-slate-600">{t("noGroups")}</p>
      ) : (
        <form action={createTraining} className="card grid gap-3 grid-cols-1 sm:grid-cols-2">
          <label className={`${label} sm:col-span-2`}>
            {t("group")}
            <select name="group_id" required defaultValue={preGroup || groupList[0].id} className="input">
              {groupList.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.owner_name} ({g.player_count})
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            {t("date")}
            <input name="date" type="date" required defaultValue={brusselsToday()} className="input" />
          </label>
          <label className={label}>
            {t("startTime")}
            <input name="start_time" type="time" className="input" />
          </label>
          <RecurrencePicker
            groupId={preGroup || groupList[0]?.id || ""}
            holidays={holidays}
            defaultUntil={defaultUntil}
            labels={recLabels}
            locale={locale}
          />
          <label className={label}>
            {t("template")}
            <select name="template_id" defaultValue={defaultTemplate} className="input">
              <option value="">{t("noTemplate")}</option>
              {standard.length > 0 && (
                <optgroup label={t("standardTemplates")}>
                  {standard.map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {tp.name} ({tp.duration_min} min)
                    </option>
                  ))}
                </optgroup>
              )}
              {own.length > 0 && (
                <optgroup label={t("ownTemplates")}>
                  {own.map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {tp.name} ({tp.duration_min} min)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label className={label}>
            {t("duration")}
            <input name="duration_min" type="number" min={15} max={300} step={5} defaultValue={60} className="input" />
          </label>
          <TrainingTrainers
            groupId={preGroup || groupList[0].id}
            me={{ id: user!.id, name: me?.full_name || me?.email || "" }}
            labels={{
              trainer1: t("trainer1"),
              trainer2: t("trainer2"),
              none: t("noTrainer2"),
              scorer: t("scorer"),
              scorer1: t("scorer1"),
              scorer2: t("scorer2"),
              scorerHelp: t("scorerHelp"),
            }}
          />
          <TrainingParams themes={themes ?? []} fold />
          <button className="btn-primary sm:col-span-2">{t("create")}</button>
        </form>
      )}
    </div>
  );
}
