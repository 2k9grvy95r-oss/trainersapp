import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate } from "@/lib/volunteer";
import { brusselsToday } from "@/lib/live";
import { deleteActivity, saveActivity, savePublicPage, skipActivityDate } from "../../work-actions";

type Occurrence = { activity_id: string; title: string; details: string | null; location: string | null; day: string; start_time: string | null; end_time: string | null };
type Birthday = { player_id: string; name: string; day: string; age: number };

type Activity = {
  id: string; title: string; details: string | null; location: string | null; starts_on: string; ends_on: string | null;
  every_weeks: number | null; start_time: string | null; end_time: string | null; skip_dates: string[]; tag_ids: string[]; public: boolean;
};

// The form for a new activity, or for a change to an existing one.
function ActivityForm({ club, back, today, tags, t, activity: a, day }: {
  club: string; back: string; today: string; tags: { id: string; name: string }[];
  t: Awaited<ReturnType<typeof getTranslations<"work">>>; activity?: Activity; day?: (d: string) => string;
}) {
  const weeks = [...new Set([1, 2, 3, 4, ...(a?.every_weeks ? [a.every_weeks] : [])])];
  const skipped = [...(a?.skip_dates ?? [])].filter((d) => d >= today).sort();
  return (
    <form action={saveActivity} className="mt-2 flex flex-col gap-2">
      <input type="hidden" name="club_id" value={club} />
      <input type="hidden" name="back" value={back} />
      {a && <input type="hidden" name="id" value={a.id} />}
      {a?.every_weeks && <p className="text-xs text-slate-500">{t("editActivityHint")}</p>}
      <input name="title" required maxLength={150} className="input" defaultValue={a?.title ?? ""} aria-label={t("activityPlaceholder")} placeholder={t("activityPlaceholder")} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="label">{t("firstDate")}</span>
          <input type="date" name="starts_on" required defaultValue={a?.starts_on ?? today} className="input" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("repeat")}</span>
          <select name="every_weeks" className="input" defaultValue={a ? (a.every_weeks ?? "") : "1"}>
            <option value="">{t("once")}</option>
            {weeks.map((n) => <option key={n} value={n}>{t("everyWeeks", { n })}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("from")}</span>
          <input type="time" name="start_time" className="input" defaultValue={a?.start_time?.slice(0, 5) ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("to")}</span>
          <input type="time" name="end_time" className="input" defaultValue={a?.end_time?.slice(0, 5) ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("lastDate")}</span>
          <input type="date" name="ends_on" className="input" defaultValue={a?.ends_on ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("location")}</span>
          <input name="location" maxLength={200} className="input" defaultValue={a?.location ?? ""} />
        </label>
      </div>
      <textarea name="details" rows={2} maxLength={2000} className="input" defaultValue={a?.details ?? ""} placeholder={t("details")} aria-label={t("details")} />
      {tags.length > 0 && (
        <fieldset className="flex flex-wrap gap-3">
          <legend className="label">{t("onlyTags")}</legend>
          {tags.map((tag) => (
            <label key={tag.id} className="flex items-center gap-1">
              <input type="checkbox" name="tag" value={tag.id} defaultChecked={a?.tag_ids.includes(tag.id)} /> {tag.name}
            </label>
          ))}
        </fieldset>
      )}
      {skipped.length > 0 && day && (
        <fieldset className="flex flex-wrap gap-3">
          <legend className="label">{t("skippedDates")}</legend>
          {skipped.map((d) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" name="skip" value={d} defaultChecked /> {day(d)}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" name="public" value="1" defaultChecked={a?.public} /> {t("showPublic")}
      </label>
      <button className="btn-primary self-start">{a ? t("save") : t("create")}</button>
    </form>
  );
}

// Club calendar: recurring and one-off club activities for the next 8 weeks, birthdays for the
// staff, and (for the administration) the public club page with teams and matches.
export default async function ActivitiesPage({ params, searchParams }: PageProps<"/club/[club]/activities">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/activities`;
  const t = await getTranslations("work");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = brusselsToday();
  const until = new Date(dayDate(today).getTime() + 56 * 86400000).toISOString().slice(0, 10);

  const [{ data: clubRow }, { data: admin }, { data: dates }, { data: birthdays }, { data: activities }, { data: tags }, { data: pub }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.rpc("club_activity_dates", { p_club: club, p_from: today, p_to: until }),
    supabase.rpc("club_birthdays", { p_club: club, p_days: 14 }),
    supabase.from("club_activity").select("*").eq("club_id", club).order("starts_on"),
    supabase.from("club_tag").select("id, name").eq("club_id", club).order("name"),
    supabase.from("club_public").select("enabled, intro").eq("club_id", club).maybeSingle(),
  ]);
  if (!clubRow) notFound();
  const list = (dates ?? []) as Occurrence[];
  const bdays = (birthdays ?? []) as Birthday[];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short" });
  const hm = (x: string | null) => (x ? x.slice(0, 5) : "");
  const back = <input type="hidden" name="back" value={path} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("activities")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("comingWeeks")}</h2>
        {!list.length && <p className="card text-sm text-slate-600">{t("noActivities")}</p>}
        {list.map((o) => (
          <div key={`${o.activity_id}-${o.day}`} className="card flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <div>
              <div className="font-semibold">{o.title}</div>
              <div className="text-xs text-slate-500">
                {day(o.day)} {hm(o.start_time)}{o.end_time && `–${hm(o.end_time)}`} {o.location && `· ${o.location}`}
              </div>
              {o.details && <div className="text-xs text-slate-600">{o.details}</div>}
            </div>
            {admin && (
              <form action={skipActivityDate}>
                <input type="hidden" name="id" value={o.activity_id} />
                <input type="hidden" name="day" value={o.day} />
                {back}
                <button className="text-xs text-slate-500 hover:underline">{t("skipDate")}</button>
              </form>
            )}
          </div>
        ))}
      </section>

      {bdays.length > 0 && (
        <section className="card flex flex-col gap-1 text-sm">
          <h2 className="font-semibold">{t("birthdays")}</h2>
          {bdays.map((b) => (
            <div key={b.player_id}>
              🎂 {day(b.day)} · {b.name} {t("turns", { age: b.age })}
            </div>
          ))}
        </section>
      )}

      {admin && (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="section-title">{t("manageActivities")}</h2>
            {((activities ?? []) as Activity[]).map((a) => (
              <div key={a.id} className="card flex flex-col gap-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <span className="font-medium">{a.title}</span>{" "}
                    <span className="text-xs text-slate-500">
                      {a.every_weeks ? t("everyWeeks", { n: a.every_weeks }) : t("once")} · {t("fromDate", { date: day(a.starts_on) })}
                      {a.ends_on && ` · ${t("untilDate", { date: day(a.ends_on) })}`}
                      {a.public && ` · ${t("public")}`}
                    </span>
                  </span>
                  <form action={deleteActivity} data-confirm>
                    <input type="hidden" name="id" value={a.id} />
                    {back}
                    <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                  </form>
                </div>
                <details>
                  <summary className="cursor-pointer text-xs text-brand">{t("editActivity")}</summary>
                  <ActivityForm club={club} back={path} today={today} tags={tags ?? []} t={t} activity={a} day={day} />
                </details>
              </div>
            ))}
            <details className="card text-sm">
              <summary className="cursor-pointer font-semibold">{t("newActivity")}</summary>
              <ActivityForm club={club} back={path} today={today} tags={tags ?? []} t={t} />
            </details>
          </section>

          <section className="card flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{t("publicPage")}</h2>
            <p className="text-xs text-slate-500">{t("publicPageHelp")}</p>
            <form action={savePublicPage} className="flex flex-col gap-2">
              <input type="hidden" name="club_id" value={club} />
              {back}
              <label className="flex items-center gap-2">
                <input type="checkbox" name="enabled" value="1" defaultChecked={pub?.enabled} /> {t("publicOn")}
              </label>
              <textarea name="intro" rows={2} maxLength={1000} className="input" defaultValue={pub?.intro ?? ""} placeholder={t("publicIntro")} />
              <button className="btn-secondary self-start">{t("save")}</button>
            </form>
            {pub?.enabled && (
              <Link href={`/teams/${club}`} className="text-brand hover:underline" target="_blank">
                {t("openPublic")}
              </Link>
            )}
          </section>
        </>
      )}
    </div>
  );
}
