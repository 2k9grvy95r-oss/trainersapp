import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { isOrgType, uniquePeople } from "@/lib/club";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import { nextDate, type FederationDate } from "@/lib/federation-dates";
import { RuleLink } from "@/components/rule-link";
import { ClubDuties, loadDuties } from "./duties";
import {
  addAction,
  addCalendarItem,
  addDocument,
  createMeeting,
  deleteAction,
  deleteCalendarItem,
  deleteDocument,
  setActionStatus,
} from "../../../../club/actions";

const TABS = ["meetings", "actions", "calendar", "duties", "documents", "functions"] as const;

type Meeting = { id: string; title: string; meeting_date: string; start_time: string | null; kind: string; minutes_approved: boolean; invited_at: string | null };
type Action = { id: string; title: string; owner: string | null; due_date: string | null; status: string; meeting_id: string | null };
type CalItem = { id: string; month: number; title: string; owner: string | null };
type Doc = { id: string; title: string; category: string; url: string | null; storage_path: string | null; visibility: string };

// The board of a club, a wing (VTTL/AFTT) or the federation (KBTTB).
export default async function BoardPage({ params, searchParams }: PageProps<"/org/[type]/[id]/board">) {
  const { type, id } = await params;
  if (!isOrgType(type)) notFound();
  const sp = await searchParams;
  const path = `/org/${type}/${id}/board`;
  const tab = await pickTab(sp, path, TABS);
  const t = await getTranslations("boardRoom");
  const tc = await getTranslations("clubHub");
  const tf = await getTranslations("clubFunctions");
  const te = await getTranslations("clubExtra");
  const tp = await getTranslations("people");
  const ty = await getTranslations("clubYear");
  const tn = await getTranslations("notifications");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const thisMonth = Number(today.slice(5, 7));

  const [{ data: name }, { data: isBoard }, { data: admin }, { data: clubPeople }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_is_board", { p_type: type, p_org: id }),
    supabase.rpc("org_can_admin", { p_type: type, p_org: id }),
    type === "club" ? supabase.rpc("can_manage_club_functions", { p_club: id }) : Promise.resolve({ data: null }),
  ]);
  if (!name || !isBoard) notFound();
  const canPeople = type === "club" ? clubPeople : admin;

  const [{ data: meetingsData }, { data: actionsData }, { data: calData }, { data: docsData }, { data: functionsData }, { data: boardUsers }] = await Promise.all([
    supabase.from("board_meeting").select("id, title, meeting_date, start_time, kind, minutes_approved, invited_at").eq("org_type", type).eq("org_id", id).order("meeting_date", { ascending: false }),
    supabase.from("board_action").select("id, title, owner, due_date, status, meeting_id").eq("org_type", type).eq("org_id", id).order("status").order("due_date", { nullsFirst: false }),
    supabase.from("board_calendar_item").select("id, month, title, owner").eq("org_type", type).eq("org_id", id).order("month").order("sort"),
    tab === "documents" ? supabase.from("board_document").select("id, title, category, url, storage_path, visibility").eq("org_type", type).eq("org_id", id).order("category").order("title") : Promise.resolve({ data: null }),
    tab === "functions" ? supabase.rpc("org_functions", { p_type: type, p_org: id }) : Promise.resolve({ data: null }),
    tab === "actions" ? supabase.rpc("org_board_users", { p_type: type, p_org: id }) : Promise.resolve({ data: null }),
  ]);
  // The fixed dates and the duties come from the regulations; a club of the AFTT only has the national dates.
  const [{ data: clubRow }, { data: fedData }] = type === "club" && (!tab || tab === "calendar" || tab === "duties")
    ? await Promise.all([
        supabase.from("club").select("province(wing(code))").eq("id", id).maybeSingle(),
        supabase.from("federation_date").select("key, month, day, wing_code, rule, days_before").order("month").order("day"),
      ])
    : [{ data: null }, { data: null }];
  const wing = (clubRow?.province as unknown as { wing: { code: string } | null } | null)?.wing?.code;
  const fixed = ((fedData ?? []) as FederationDate[]).filter((d) => !d.wing_code || d.wing_code === wing);
  const duties = wing === "VTTL" && (!tab || tab === "duties") ? await loadDuties(supabase, id, today) : null;
  const people = uniquePeople((boardUsers ?? []) as { user_id: string; name: string }[]);
  const meetings = (meetingsData ?? []) as Meeting[];
  const actions = (actionsData ?? []) as Action[];
  const cal = (calData ?? []) as CalItem[];
  const next = [...meetings].reverse().find((m) => m.meeting_date >= today);
  const openActions = actions.filter((a) => a.status !== "done");
  const late = openActions.filter((a) => a.due_date && a.due_date < today).length;
  const monthName = (m: number) => format.dateTime(new Date(Date.UTC(2024, m - 1, 15)), { month: "long", timeZone: "UTC" });
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const back = (n: string) => <input type="hidden" name="back" value={`${path}?tab=${n}`} />;
  const orgFields = (
    <>
      <input type="hidden" name="org_type" value={type} />
      <input type="hidden" name="org_id" value={id} />
    </>
  );
  const docHref = (d: Doc) => d.url ?? `/club/documents/${d.id}`;
  const soon = (m: number) => m === thisMonth || m === (thisMonth % 12) + 1;
  const thisMonthItems = cal.filter((c) => soon(c.month));
  const soonFixed = fixed.filter((d) => soon(d.month) && nextDate(d, today) <= addDaysIso(today, 62));
  const shortDay = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{tc("board")}</h1>
        <p className="page-sub">{name}</p>
      </div>
      <TabBack href={tab ? path : "/club"} label={tab ? tc("board") : tc("title")} tab={tab} />
      <Flash msg={sp.msg} />

      {!tab && (
        <>
          {next && (
            <Link href={`${path}/${next.id}`} className="hero flex flex-col gap-1">
              <span className="text-xs opacity-70">{t("nextMeeting")}</span>
              <span className="text-lg font-bold">{next.title}</span>
              <span className="text-sm opacity-80">{day(next.meeting_date)} {next.start_time?.slice(0, 5) ?? ""}</span>
            </Link>
          )}
          <Tiles
            items={[
              { href: `${path}?tab=meetings`, title: t("meetings"), sub: t("meetingCount", { count: meetings.length }), icon: "groups", tone: "violet" },
              { href: `${path}?tab=actions`, title: t("actions"), sub: late ? t("late", { count: late }) : t("openCount", { count: openActions.length }), icon: "list", tone: late ? "rose" : "teal", badge: late },
              { href: `${path}?tab=calendar`, title: t("calendar"), sub: t("calendarSub"), icon: "trainings", tone: "amber" },
              duties && { href: `${path}?tab=duties`, title: ty("duties"), sub: duties.open ? ty("dutiesOpen", { count: duties.open }) : ty("dutiesDone"), icon: "shield", tone: duties.open ? "amber" : "teal", badge: duties.open },
              { href: `${path}?tab=documents`, title: t("documents"), sub: t("documentsSub"), icon: "book", tone: "blue" },
              { href: `${path}?tab=functions`, title: t("functions"), icon: "user", tone: "slate" },
              { href: `/org/${type}/${id}/finance`, title: tc("finance"), icon: "chart", tone: "teal" },
            ]}
          />
          {thisMonthItems.length + soonFixed.length > 0 && (
            <section className="card flex flex-col gap-1 text-sm">
              <h2 className="font-semibold">{t("nowOnCalendar")}</h2>
              <ul className="list-disc pl-5">
                {soonFixed.map((d) => (
                  <li key={d.key}><strong>{shortDay(nextDate(d, today))}</strong>: {tn(`fed.${d.key}`)} <RuleLink rule={d.rule} /></li>
                ))}
                {thisMonthItems.map((c) => (
                  <li key={c.id}>{monthName(c.month)}: {c.title}{c.owner ? ` (${c.owner})` : ""}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {tab === "meetings" && (
        <>
          {admin && (
            <form action={createMeeting} className="card flex flex-col gap-2 text-sm">
              {orgFields}
              {back("meetings")}
              <h2 className="font-semibold">{t("newMeeting")}</h2>
              <input name="title" required className="input" defaultValue={t("defaultTitle")} aria-label={t("title")} />
              <div className="flex flex-wrap gap-2">
                <input name="meeting_date" type="date" required className="input" defaultValue={addDaysIso(today, 14)} aria-label={t("date")} />
                <input name="start_time" type="time" className="input" defaultValue="20:00" aria-label={t("time")} />
                <input name="location" className="input flex-1" placeholder={t("location")} aria-label={t("location")} />
              </div>
              <select name="kind" className="input" aria-label={t("kind")}>
                <option value="board">{t("kind_board")}</option>
                <option value="general_assembly">{t("kind_general_assembly")}</option>
                <option value="other">{t("kind_other")}</option>
              </select>
              <button className="btn-primary self-start">{t("create")}</button>
            </form>
          )}
          <section className="card flex flex-col gap-1 text-sm">
            <ul className="flex flex-col divide-y divide-slate-100">
              {meetings.map((m) => (
                <li key={m.id} className="py-2">
                  <Link href={`${path}/${m.id}`} className="flex items-center justify-between gap-2 hover:text-brand">
                    <span>
                      <span className="font-medium">{m.title}</span>
                      <span className="block text-xs text-slate-500">{day(m.meeting_date)} · {t(`kind_${m.kind}`)}</span>
                    </span>
                    <span className="text-xs">{m.minutes_approved ? t("approved") : m.meeting_date < today ? t("minutesOpen") : m.invited_at ? t("invited") : ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {!meetings.length && <p className="text-slate-600">{t("noMeetings")}</p>}
          </section>
        </>
      )}

      {tab === "actions" && (
        <>
          <section className="card flex flex-col gap-1 text-sm">
            <ul className="flex flex-col divide-y divide-slate-100">
              {actions.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className={a.status === "done" ? "text-slate-400 line-through" : ""}>
                    <div>{a.title}</div>
                    <div className={`text-xs ${a.status !== "done" && a.due_date && a.due_date < today ? "text-red-700" : "text-slate-500"}`}>
                      {a.owner ?? "–"}{a.due_date ? ` · ${day(a.due_date)}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {(["open", "busy", "done"] as const).map((s) => (
                      <form key={s} action={setActionStatus}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="status" value={s} />
                        {back("actions")}
                        <button className={`chip text-xs ${a.status === s ? "bg-ink text-white" : ""}`}>{t(`status_${s}`)}</button>
                      </form>
                    ))}
                    <form action={deleteAction} data-confirm>
                      <input type="hidden" name="id" value={a.id} />
                      {back("actions")}
                      <button className="ml-1 text-xs text-red-700" aria-label={t("remove")}>×</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">{te("actionReminder")}</p>
            {!actions.length && <p className="text-slate-600">{t("noActions")}</p>}
          </section>
          <form action={addAction} className="card flex flex-wrap items-end gap-2 text-sm">
            {orgFields}
            {back("actions")}
            <label className="flex flex-1 flex-col gap-1">
              <span className="label">{t("action")}</span>
              <input name="title" required className="input" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{t("owner")}</span>
              {people.length > 0 ? (
                <select name="owner_user_id" defaultValue="" className="input w-44">
                  <option value="">–</option>
                  {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                </select>
              ) : (
                <input name="owner" className="input w-36" />
              )}
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{t("due")}</span>
              <input name="due_date" type="date" className="input" />
            </label>
            <button className="btn-primary">{t("add")}</button>
          </form>
        </>
      )}

      {tab === "calendar" && (
        <>
          <p className="text-xs text-slate-500">{t("calendarHelp")}</p>
          {fixed.length > 0 && <p className="text-xs text-slate-500">{ty("fixedHelp")}</p>}
          {[...Array(12)].map((_, i) => {
            const m = ((thisMonth - 1 + i) % 12) + 1;
            const items = cal.filter((c) => c.month === m);
            const dates = fixed.filter((d) => d.month === m);
            return (
              <section key={m} className={`card flex flex-col gap-1 text-sm ${m === thisMonth ? "ring-2 ring-brand" : ""}`}>
                <h2 className="font-semibold capitalize">{monthName(m)}</h2>
                <ul className="flex flex-col gap-1">
                  {dates.map((d) => (
                    <li key={d.key} className="rounded-lg bg-amber-50 px-2 py-1">
                      <strong className="tabular-nums">{shortDay(nextDate(d, today))}</strong>: {tn(`fed.${d.key}`)} <RuleLink rule={d.rule} />
                    </li>
                  ))}
                  {items.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2">
                      <span>{c.title}{c.owner ? <span className="text-xs text-slate-500"> · {c.owner}</span> : null}</span>
                      {admin && (
                        <form action={deleteCalendarItem} data-confirm>
                          <input type="hidden" name="id" value={c.id} />
                          {back("calendar")}
                          <button className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
                {!items.length && !dates.length && <p className="text-xs text-slate-400">–</p>}
              </section>
            );
          })}
          {admin && (
            <form action={addCalendarItem} className="card flex flex-wrap items-end gap-2 text-sm">
              {orgFields}
              {back("calendar")}
              <select name="month" className="input" defaultValue={thisMonth} aria-label={t("month")}>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{monthName(i + 1)}</option>
                ))}
              </select>
              <input name="title" required className="input flex-1" placeholder={t("task")} aria-label={t("task")} />
              <input name="owner" className="input w-36" placeholder={t("owner")} aria-label={t("owner")} />
              <button className="btn-primary">{t("add")}</button>
            </form>
          )}
        </>
      )}

      {tab === "duties" && duties && <ClubDuties club={id} admin={!!admin} data={duties} />}

      {tab === "documents" && (
        <>
          <section className="card flex flex-col gap-1 text-sm">
            <ul className="flex flex-col divide-y divide-slate-100">
              {((docsData ?? []) as Doc[]).map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    <a href={docHref(d)} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{d.title}</a>
                    <span className="block text-xs text-slate-500">{t(`cat_${d.category}`)} · {t(`vis_${d.visibility}`)}</span>
                  </span>
                  {admin && (
                    <form action={deleteDocument} data-confirm>
                      <input type="hidden" name="id" value={d.id} />
                      {back("documents")}
                      <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {!docsData?.length && <p className="text-slate-600">{t("noDocuments")}</p>}
          </section>
          {admin && (
            <form action={addDocument} className="card flex flex-col gap-2 text-sm">
              {orgFields}
              {back("documents")}
              <h2 className="font-semibold">{t("newDocument")}</h2>
              <p className="text-xs text-slate-500">{type === "club" ? t("clubDocsHelp") : t("orgDocsHelp")}</p>
              <input name="title" required className="input" placeholder={t("docTitle")} aria-label={t("docTitle")} />
              <input name="url" className="input" placeholder={t("docUrl")} aria-label={t("docUrl")} />
              {type !== "club" && <input name="file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" className="text-sm" aria-label={t("docFile")} />}
              <div className="flex flex-wrap gap-2">
                <select name="category" className="input" aria-label={t("category")}>
                  {["regulation", "statutes", "minutes", "policy", "form", "other"].map((c) => (
                    <option key={c} value={c}>{t(`cat_${c}`)}</option>
                  ))}
                </select>
                <select name="visibility" className="input" aria-label={t("visibility")}>
                  <option value="board">{t("vis_board")}</option>
                  <option value="members">{t("vis_members")}</option>
                  {type !== "club" && <option value="everyone">{t("vis_everyone")}</option>}
                </select>
              </div>
              <button className="btn-primary self-start">{t("add")}</button>
            </form>
          )}
        </>
      )}

      {tab === "functions" && (
        <section className="card flex flex-col gap-2 text-sm">
          <ul className="flex flex-col divide-y divide-slate-100">
            {((functionsData ?? []) as { id: string; function: string; name: string; email: string | null }[]).map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                <span><span className="font-medium">{tf(f.function)}</span>: {f.name}{f.email && <span className="block text-xs text-slate-500">{f.email}</span>}</span>
              </li>
            ))}
          </ul>
          {canPeople && <Link href={`/people/${type}/${id}`} className="btn-secondary self-start">{tp("title")}</Link>}
        </section>
      )}
    </div>
  );
}
