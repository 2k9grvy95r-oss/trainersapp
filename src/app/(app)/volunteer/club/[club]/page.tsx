import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { siteUrl } from "@/lib/site";
import { CLUB_FUNCTIONS, dayDate, todayBrussels } from "@/lib/volunteer";
import {
  addGuest,
  addInterest,
  assignFunction,
  createEvent,
  removeFunction,
  removeInterest,
  removeRow,
  saveFinance,
} from "../../actions";

const TABS = ["events", "new", "templates", "guests", "functions", "account", "interests", "counts"] as const;

type EventRow = { id: string; title: string; starts_on: string; ends_on: string; is_template: boolean; registration_open: boolean; orders_open: boolean };

// Club management for volunteer work: events, templates, guests, club functions, bank account.
export default async function VolunteerClubPage({ params, searchParams }: PageProps<"/volunteer/club/[club]">) {
  const { club } = await params;
  const sp = await searchParams;
  const tab = await pickTab(sp, `/volunteer/club/${club}`, TABS);
  const t = await getTranslations("volunteer");
  const tf = await getTranslations("clubFunctions");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const path = `/volunteer/club/${club}`;

  const [{ data: clubRow }, { data: canManage }, { data: canFunctions }, { data: canMoney }, { data: eventsData }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_volunteering", { p_club: club }),
    supabase.rpc("can_manage_club_functions", { p_club: club }),
    supabase.rpc("can_manage_club_money", { p_club: club }),
    supabase
      .from("volunteer_event")
      .select("id, title, starts_on, ends_on, is_template, registration_open, orders_open")
      .eq("club_id", club)
      .order("starts_on", { ascending: false }),
  ]);
  if (!clubRow) notFound();
  const events = (eventsData ?? []) as EventRow[];
  const real = events.filter((e) => !e.is_template);
  const upcoming = real.filter((e) => e.ends_on >= today).reverse();
  const past = real.filter((e) => e.ends_on < today);
  const templates = events.filter((e) => e.is_template);
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const seasonStart = `${Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 7 ? 1 : 0)}-07-01`;

  const [{ data: guests }, { data: functions }, { data: finance }, { data: interests }, { data: counts }] = await Promise.all([
    tab === "guests" ? supabase.from("volunteer_guest").select("id, name, email, phone, token").eq("club_id", club).order("name") : Promise.resolve({ data: null }),
    tab === "functions" ? supabase.rpc("club_functions", { p_club: club }) : Promise.resolve({ data: null }),
    tab === "account" ? supabase.from("club_finance").select("iban, bic, account_name").eq("club_id", club).maybeSingle() : Promise.resolve({ data: null }),
    tab === "interests" ? supabase.from("volunteer_interest").select("id, name").eq("club_id", club).order("sort").order("name") : Promise.resolve({ data: null }),
    tab === "counts" ? supabase.rpc("volunteer_counts", { p_club: club, p_from: seasonStart }) : Promise.resolve({ data: null }),
  ]);
  const site = tab === "guests" ? await siteUrl() : "";
  const back = (name: string) => <input type="hidden" name="back" value={`${path}?tab=${name}`} />;
  const clubId = <input type="hidden" name="club_id" value={club} />;

  const eventList = (list: EventRow[]) =>
    list.length ? (
      <ul className="flex flex-col divide-y divide-slate-100">
        {list.map((e) => (
          <li key={e.id} className="py-2 text-sm">
            <Link href={`/volunteer/${e.id}`} className="flex flex-wrap items-center justify-between gap-2 hover:text-brand">
              <span>
                <span className="font-medium">{e.title}</span>
                <span className="block text-xs text-slate-500">{e.starts_on === e.ends_on ? day(e.starts_on) : `${day(e.starts_on)} – ${day(e.ends_on)}`}</span>
              </span>
              <span className="flex gap-1 text-xs">
                {e.registration_open && <span className="chip">{t("registrationShort")}</span>}
                {e.orders_open && <span className="chip">{t("ordersShort")}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-slate-600">{t("noEvents")}</p>
    );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{clubRow.name}</h1>
        <p className="page-sub">{t("clubSub")}</p>
      </div>
      <TabBack href={tab ? path : "/volunteer"} label={tab ? clubRow.name : t("title")} tab={tab} />
      <Flash msg={sp.msg} />

      {!tab && (
        <Tiles
          items={[
            { href: `${path}?tab=events`, title: t("events"), sub: t("upcomingCount", { count: upcoming.length }), icon: "trainings", tone: "teal" },
            canManage && { href: `${path}?tab=new`, title: t("newEvent"), icon: "plus", tone: "blue" },
            canManage && { href: `${path}?tab=templates`, title: t("templates"), sub: t("count", { count: templates.length }), icon: "copy", tone: "violet" },
            canManage && { href: `${path}?tab=guests`, title: t("guests"), sub: t("guestsSub"), icon: "mail", tone: "amber" },
            { href: `${path}?tab=functions`, title: t("functions"), sub: t("functionsSub"), icon: "groups", tone: "slate" },
            canMoney && { href: `${path}?tab=account`, title: t("account"), sub: t("accountSub"), icon: "tag", tone: "slate" },
            canManage && { href: `${path}?tab=interests`, title: t("interests"), icon: "list", tone: "blue" },
            canManage && { href: `${path}?tab=counts`, title: t("counts"), sub: t("countsSub"), icon: "chart", tone: "teal" },
          ]}
        />
      )}

      {tab === "events" && (
        <>
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("upcoming")}</h2>
            {eventList(upcoming)}
          </section>
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("past")}</h2>
            {eventList(past.slice(0, 20))}
          </section>
        </>
      )}

      {tab === "new" && canManage && (
        <form action={createEvent} className="card flex flex-col gap-3">
          {clubId}
          {back("new")}
          <h2 className="font-semibold">{t("newEvent")}</h2>
          {templates.length > 0 && (
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("fromTemplate")}</span>
              <select name="template_id" className="input" defaultValue="">
                <option value="">{t("emptyEvent")}</option>
                {templates.map((e) => (
                  <option key={e.id} value={e.id}>{e.title}</option>
                ))}
              </select>
              <span className="text-xs text-slate-500">{t("fromTemplateHelp")}</span>
            </label>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("eventTitle")}</span>
            <input name="title" className="input" placeholder={t("eventTitlePlaceholder")} />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("from")}</span>
              <input name="starts_on" type="date" required className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("to")}</span>
              <input name="ends_on" type="date" className="input" />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_template" /> {t("saveAsTemplate")}
          </label>
          <button className="btn-primary self-start">{t("create")}</button>
        </form>
      )}

      {tab === "templates" && canManage && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("templates")}</h2>
          <p className="text-xs text-slate-500">{t("templatesHelp")}</p>
          {eventList(templates)}
        </section>
      )}

      {tab === "guests" && canManage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("guests")}</h2>
          <p className="text-xs text-slate-500">{t("guestsHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {((guests ?? []) as { id: string; name: string; email: string | null; phone: string | null; token: string }[]).map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <div className="font-medium">{g.name}</div>
                  <div className="text-xs text-slate-500">{[g.email, g.phone].filter(Boolean).join(" · ") || "–"}</div>
                  <div className="break-all text-xs text-slate-400">{site}/v/{g.token}</div>
                </div>
                <form action={removeRow}>
                  <input type="hidden" name="table" value="volunteer_guest" />
                  <input type="hidden" name="id" value={g.id} />
                  {back("guests")}
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addGuest} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            {clubId}
            {back("guests")}
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="label">{t("name")}</span>
              <input name="name" required className="input" />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="label">{t("email")}</span>
              <input name="email" type="email" className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("phone")}</span>
              <input name="phone" className="input w-36" />
            </label>
            <button className="btn-primary">{t("add")}</button>
          </form>
        </section>
      )}

      {tab === "functions" && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("functions")}</h2>
          <p className="text-xs text-slate-500">{t("functionsHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {((functions ?? []) as { id: string; function: string; name: string; email: string | null }[]).map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <span className="font-medium">{tf(f.function)}</span>: {f.name}
                  {f.email && <span className="block text-xs text-slate-500">{f.email}</span>}
                </div>
                {canFunctions && (
                  <form action={removeFunction}>
                    <input type="hidden" name="id" value={f.id} />
                    {back("functions")}
                    <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {canFunctions && (
            <form action={assignFunction} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              {clubId}
              {back("functions")}
              <label className="flex flex-1 flex-col gap-1 text-sm">
                <span className="label">{t("email")}</span>
                <input name="email" type="email" required className="input" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="label">{t("function")}</span>
                <select name="function" required className="input">
                  {CLUB_FUNCTIONS.map((f) => (
                    <option key={f} value={f}>{tf(f)}</option>
                  ))}
                </select>
              </label>
              <button className="btn-primary">{t("add")}</button>
            </form>
          )}
        </section>
      )}

      {tab === "account" && canMoney && (
        <form action={saveFinance} className="card flex flex-col gap-3">
          {clubId}
          {back("account")}
          <h2 className="font-semibold">{t("account")}</h2>
          <p className="text-xs text-slate-500">{t("accountHelp")}</p>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">IBAN</span>
            <input name="iban" className="input" defaultValue={finance?.iban ?? ""} placeholder="BE.." />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">BIC</span>
            <input name="bic" className="input" defaultValue={finance?.bic ?? ""} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("accountName")}</span>
            <input name="account_name" className="input" defaultValue={finance?.account_name ?? ""} placeholder={clubRow.name} />
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      )}

      {tab === "interests" && canManage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("interests")}</h2>
          <p className="text-xs text-slate-500">{t("interestsHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {((interests ?? []) as { id: string; name: string }[]).map((i) => (
              <li key={i.id} className="flex items-center justify-between py-2 text-sm">
                <span>{i.name}</span>
                <form action={removeInterest}>
                  <input type="hidden" name="id" value={i.id} />
                  {back("interests")}
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addInterest} className="flex flex-wrap gap-2">
            {clubId}
            {back("interests")}
            <input name="name" required className="input flex-1" aria-label={t("interests")} />
            <button className="btn-primary">{t("add")}</button>
          </form>
        </section>
      )}

      {tab === "counts" && canManage && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("counts")}</h2>
          <p className="text-xs text-slate-500">{t("countsHelp", { date: day(seasonStart) })}</p>
          {counts?.length ? (
            <table className="text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1">{t("name")}</th>
                  <th className="py-1 text-right">{t("shifts")}</th>
                  <th className="py-1 text-right">{t("events")}</th>
                </tr>
              </thead>
              <tbody>
                {(counts as { name: string; guest: boolean; shifts: number; events: number }[]).map((c) => (
                  <tr key={`${c.name}-${c.guest}`} className="border-t border-slate-100">
                    <td className="py-1">{c.name}{c.guest ? " *" : ""}</td>
                    <td className="py-1 text-right">{c.shifts}</td>
                    <td className="py-1 text-right">{c.events}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-slate-600">{t("noCounts")}</p>
          )}
        </section>
      )}
    </div>
  );
}
