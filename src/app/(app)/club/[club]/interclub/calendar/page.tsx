import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { siteUrl } from "@/lib/site";

// A calendar per team: players, family and supporters subscribe once and always have the right dates.
export default async function TeamCalendarPage({ params }: PageProps<"/club/[club]/interclub/calendar">) {
  const { club } = await params;
  const t = await getTranslations("interclub");
  const tm = await getTranslations("more");
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: teams }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.from("interclub_team").select("id, name, division, calendar_token").eq("club_id", club).order("sort").order("name"),
  ]);
  if (!clubRow) notFound();
  const base = await siteUrl();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("calendarTitle")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href={`/club/${club}/interclub`} label={t("title")} tab={null} />
      <p className="text-sm text-slate-600">{t("calendarHelp")}</p>
      {!teams?.length && <p className="card text-sm text-slate-600">{t("calendarNone")}</p>}
      {teams?.map((x) => {
        const url = `${base}/cal/team/${x.calendar_token}.ics`;
        return (
          <section key={x.id} aria-label={x.name} className="card flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{x.name}</h2>
            {x.division && <p className="text-xs text-slate-500">{x.division}</p>}
            <a href={url.replace(/^https?:/, "webcal:")} className="btn-primary self-start">{tm("calendarSubscribe")}</a>
            <input readOnly value={url} aria-label={t("calendarLink", { team: x.name })} className="input font-mono text-xs" />
          </section>
        );
      })}
      {!!teams?.length && (
        <ul className="list-disc pl-5 text-xs text-slate-500">
          <li>{tm("calendarStepPhone")}</li>
          <li>{tm("calendarStepGoogle")}</li>
          <li>{tm("calendarStepOutlook")}</li>
        </ul>
      )}
    </div>
  );
}
