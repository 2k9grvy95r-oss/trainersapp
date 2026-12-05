import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { BOARD_FUNCTIONS, isOrgType } from "@/lib/club";
import { supabaseEnv } from "@/lib/env";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import {
  addAction,
  addCalendarItem,
  addDocument,
  assignOrgFunction,
  createMeeting,
  deleteAction,
  deleteCalendarItem,
  deleteDocument,
  removeOrgFunction,
  setActionStatus,
} from "../../../../club/actions";

const TABS = ["meetings", "actions", "calendar", "documents", "functions"] as const;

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
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const thisMonth = Number(today.slice(5, 7));

  const [{ data: name }, { data: isBoard }, { data: admin }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_is_board", { p_type: type, p_org: id }),
    supabase.rpc("org_can_admin", { p_type: type, p_org: id }),
  ]);
  if (!name || !isBoard) notFound();

  const [{ data: meetingsData }, { data: actionsData }, { data: calData }, { data: docsData }, { data: functionsData }] = await Promise.all([
    supabase.from("board_meeting").select("id, title, meeting_date, start_time, kind, minutes_approved, invited_at").eq("org_type", type).eq("org_id", id).order("meeting_date", { ascending: false }),
    supabase.from("board_action").select("id, title, owner, due_date, status, meeting_id").eq("org_type", type).eq("org_id", id).order("status").order("due_date", { nullsFirst: false }),
    supabase.from("board_calendar_item").select("id, month, title, owner").eq("org_type", type).eq("org_id", id).order("month").order("sort"),
    tab === "documents" ? supabase.from("board_document").select("id, title, category, url, storage_path, visibility").eq("org_type", type).eq("org_id", id).order("category").order("title") : Promise.resolve({ data: null }),
    tab === "functions" ? supabase.rpc("org_functions", { p_type: type, p_org: id }) : Promise.resolve({ data: null }),
  ]);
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
  const { url: base } = supabaseEnv();
  const docHref = (d: Doc) => d.url ?? `${base.replace(/\/$/, "")}/storage/v1/object/public/regulations/${d.storage_path}`;
  const thisMonthItems = cal.filter((c) => c.month === thisMonth || c.month === (thisMonth % 12) + 1);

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
              { href: `${path}?tab=documents`, title: t("documents"), sub: t("documentsSub"), icon: "book", tone: "blue" },
              { href: `${path}?tab=functions`, title: t("functions"), icon: "user", tone: "slate" },
              { href: `/org/${type}/${id}/finance`, title: tc("finance"), icon: "chart", tone: "teal" },
            ]}
          />
          {thisMonthItems.length > 0 && (
            <section className="card flex flex-col gap-1 text-sm">
              <h2 className="font-semibold">{t("nowOnCalendar")}</h2>
              <ul className="list-disc pl-5">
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
                    <form action={deleteAction}>
                      <input type="hidden" name="id" value={a.id} />
                      {back("actions")}
                      <button className="ml-1 text-xs text-red-700" aria-label={t("remove")}>×</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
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
              <input name="owner" className="input w-36" />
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
          {[...Array(12)].map((_, i) => {
            const m = ((thisMonth - 1 + i) % 12) + 1;
            const items = cal.filter((c) => c.month === m);
            return (
              <section key={m} className={`card flex flex-col gap-1 text-sm ${m === thisMonth ? "ring-2 ring-brand" : ""}`}>
                <h2 className="font-semibold capitalize">{monthName(m)}</h2>
                <ul className="flex flex-col gap-1">
                  {items.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2">
                      <span>{c.title}{c.owner ? <span className="text-xs text-slate-500"> · {c.owner}</span> : null}</span>
                      {admin && (
                        <form action={deleteCalendarItem}>
                          <input type="hidden" name="id" value={c.id} />
                          {back("calendar")}
                          <button className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
                {!items.length && <p className="text-xs text-slate-400">–</p>}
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
                    <form action={deleteDocument}>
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
                {admin && type !== "club" && (
                  <form action={removeOrgFunction}>
                    <input type="hidden" name="id" value={f.id} />
                    {back("functions")}
                    <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {type === "club" ? (
            <Link href={`/volunteer/club/${id}?tab=functions`} className="text-brand">{t("clubFunctionsLink")}</Link>
          ) : (
            admin && (
              <form action={assignOrgFunction} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2">
                {orgFields}
                {back("functions")}
                <input name="email" type="email" required className="input flex-1" placeholder="e-mail" aria-label="e-mail" />
                <select name="function" className="input" aria-label={t("functions")}>
                  {BOARD_FUNCTIONS.map((f) => (
                    <option key={f} value={f}>{tf(f)}</option>
                  ))}
                </select>
                <button className="btn-primary">{t("add")}</button>
              </form>
            )
          )}
        </section>
      )}
    </div>
  );
}
