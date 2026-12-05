import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { dayDate, todayBrussels } from "@/lib/volunteer";
import { cancelSignup, saveVolunteerProfile } from "./actions";

type MyClub = { club_id: string; club: string; functions: string[]; manage_volunteers: boolean };
type Shift = { signup_id: string; event_id: string; event: string; club: string; day: string; starts_at: string; ends_at: string; task: string };

// "Vrijwilligers": my shifts, events of my clubs that look for helpers, my volunteer form,
// and the way into the club management for whoever holds a club function.
export default async function VolunteerPage({ searchParams }: PageProps<"/volunteer">) {
  const sp = await searchParams;
  const tab = await pickTab(sp, "/volunteer", ["shifts", "profile"]);
  const t = await getTranslations("volunteer");
  const tf = await getTranslations("clubFunctions");
  const tc = await getTranslations("clubHub");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const today = todayBrussels();

  const [{ data: clubsData }, { data: shiftsData }, { data: eventsData }] = await Promise.all([
    supabase.rpc("my_club_functions"),
    supabase.rpc("my_volunteer_shifts"),
    supabase
      .from("volunteer_event")
      .select("id, title, starts_on, ends_on, club_id, registration_open, orders_open, order_token, club(name)")
      .eq("is_template", false)
      .gte("ends_on", today)
      .order("starts_on"),
  ]);
  const clubs = (clubsData ?? []) as MyClub[];
  const shifts = (shiftsData ?? []) as Shift[];
  const events = ((eventsData ?? []) as unknown as {
    id: string; title: string; starts_on: string; ends_on: string; club_id: string; registration_open: boolean;
    orders_open: boolean; order_token: string; club: { name: string } | null;
  }[]).filter((e) => e.registration_open || e.orders_open);
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  const profileClub = typeof sp.club === "string" ? sp.club : clubs[0]?.club_id;
  const [{ data: interests }, { data: myProfile }] = profileClub
    ? await Promise.all([
        supabase.from("volunteer_interest").select("id, name").eq("club_id", profileClub).order("sort").order("name"),
        supabase.from("volunteer_profile").select("interests, availability, skills, phone").eq("club_id", profileClub).eq("user_id", user.id).maybeSingle(),
      ])
    : [{ data: [] }, { data: null }];

  const managed = clubs.filter((c) => c.manage_volunteers || c.functions.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{t("sub")}</p>
      </div>
      <TabBack href={tab ? "/volunteer" : "/club"} label={tab ? t("title") : tc("title")} tab={tab} />
      <Flash msg={sp.msg} />

      {!tab && (
        <>
          <Tiles
            items={[
              { href: "/volunteer?tab=shifts", title: t("myShifts"), sub: t("shiftCount", { count: shifts.length }), icon: "trainings", tone: "teal" },
              clubs.length > 0 && { href: "/volunteer?tab=profile", title: t("myProfile"), sub: t("myProfileSub"), icon: "user", tone: "blue" },
              ...managed.map((c) => ({
                href: `/volunteer/club/${c.club_id}`,
                title: t("manageClub", { club: c.club }),
                sub: c.functions.map((f) => tf(f)).join(", ") || t("manager"),
                icon: "club" as const,
                tone: "violet" as const,
              })),
            ]}
          />

          <section className="flex flex-col gap-2">
            <h2 className="section-title">{t("openEvents")}</h2>
            {events.length ? (
              <ul className="flex flex-col gap-2">
                {events.map((e) => (
                  <li key={e.id} className="card flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{e.title}</div>
                      <div className="text-sm text-slate-500">
                        {e.club?.name} · {e.starts_on === e.ends_on ? day(e.starts_on) : `${day(e.starts_on)} – ${day(e.ends_on)}`}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {e.registration_open && (
                        <Link href={`/volunteer/${e.id}`} className="btn-primary px-3 py-1 text-sm">{t("iHelp")}</Link>
                      )}
                      {e.orders_open && (
                        <Link href={`/order/${e.order_token}`} className="btn-secondary px-3 py-1 text-sm">{t("orderMeal")}</Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="card text-sm text-slate-600">{t("noOpenEvents")}</p>
            )}
          </section>
        </>
      )}

      {tab === "shifts" && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("myShifts")}</h2>
          {shifts.length ? (
            <ul className="flex flex-col divide-y divide-slate-100">
              {shifts.map((s) => (
                <li key={s.signup_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <Link href={`/volunteer/${s.event_id}`} className="hover:text-brand">
                    <span className="font-medium">{day(s.day)} {s.starts_at}–{s.ends_at}</span>
                    <span className="block text-slate-500">{s.task} · {s.event} · {s.club}</span>
                  </Link>
                  {s.day >= today && (
                    <form action={cancelSignup}>
                      <input type="hidden" name="signup_id" value={s.signup_id} />
                      <input type="hidden" name="back" value="/volunteer?tab=shifts" />
                      <button className="text-xs text-red-700 hover:underline">{t("cancel")}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("noShifts")}</p>
          )}
        </section>
      )}

      {tab === "profile" && profileClub && (
        <form action={saveVolunteerProfile} className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("myProfile")}</h2>
          <p className="text-xs text-slate-500">{t("profileHelp")}</p>
          {clubs.length > 1 && (
            <div className="flex flex-wrap gap-2 text-sm">
              {clubs.map((c) => (
                <Link key={c.club_id} href={`/volunteer?tab=profile&club=${c.club_id}`} className={`chip ${c.club_id === profileClub ? "bg-ink text-white" : ""}`}>
                  {c.club}
                </Link>
              ))}
            </div>
          )}
          <input type="hidden" name="club_id" value={profileClub} />
          <input type="hidden" name="back" value={`/volunteer?tab=profile&club=${profileClub}`} />
          {!!interests?.length && (
            <fieldset className="flex flex-col gap-1">
              <legend className="label">{t("interests")}</legend>
              {interests.map((i) => (
                <label key={i.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="interest" value={i.id} defaultChecked={(myProfile?.interests ?? []).includes(i.id)} />
                  {i.name}
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("availability")}</span>
            <input name="availability" className="input" defaultValue={myProfile?.availability ?? ""} placeholder={t("availabilityPlaceholder")} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("skills")}</span>
            <input name="skills" className="input" defaultValue={myProfile?.skills ?? ""} placeholder={t("skillsPlaceholder")} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("phone")}</span>
            <input name="phone" className="input" defaultValue={myProfile?.phone ?? ""} />
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      )}
    </div>
  );
}
