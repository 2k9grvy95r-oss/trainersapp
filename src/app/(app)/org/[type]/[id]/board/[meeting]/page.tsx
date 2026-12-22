import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { isOrgType, uniquePeople } from "@/lib/club";
import { dayDate } from "@/lib/volunteer";
import {
  addAction,
  addAgendaItem,
  deleteAgendaItem,
  deleteMeeting,
  inviteMeeting,
  saveAttendance,
  saveDecision,
  saveMeeting,
} from "../../../../../club/actions";

// One board meeting: details, agenda with decisions (= the minutes), attendance, new actions.
export default async function MeetingPage({ params, searchParams }: PageProps<"/org/[type]/[id]/board/[meeting]">) {
  const { type, id, meeting } = await params;
  if (!isOrgType(type)) notFound();
  const sp = await searchParams;
  const path = `/org/${type}/${id}/board/${meeting}`;
  const t = await getTranslations("boardRoom");
  const te = await getTranslations("clubExtra");
  const tf = await getTranslations("clubFunctions");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: m }, { data: items }, { data: att }, { data: members }, { data: admin }, { data: actions }] = await Promise.all([
    supabase.from("board_meeting").select("id, title, meeting_date, start_time, location, kind, notes, minutes_approved, invited_at").eq("id", meeting).eq("org_type", type).eq("org_id", id).maybeSingle(),
    supabase.from("board_agenda_item").select("id, sort, title, presenter, decision").eq("meeting_id", meeting).order("sort"),
    supabase.from("board_attendance").select("user_id, status").eq("meeting_id", meeting),
    supabase.rpc("org_board_users", { p_type: type, p_org: id }),
    supabase.rpc("org_can_admin", { p_type: type, p_org: id }),
    supabase.from("board_action").select("id, title, owner, due_date, status").eq("org_type", type).eq("org_id", id).neq("status", "done").order("due_date", { nullsFirst: false }),
  ]);
  if (!m) notFound();
  const back = <input type="hidden" name="back" value={path} />;
  const day = format.dateTime(dayDate(m.meeting_date), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const attendance = new Map(((att ?? []) as { user_id: string; status: string }[]).map((a) => [a.user_id, a.status]));
  const people = uniquePeople((members ?? []) as { user_id: string; name: string; function: string }[]);
  const agenda = (items ?? []) as { id: string; sort: number; title: string; presenter: string | null; decision: string | null }[];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{m.title}</h1>
        <p className="page-sub">{day} {m.start_time?.slice(0, 5) ?? ""}{m.location ? ` · ${m.location}` : ""}</p>
      </div>
      <TabBack href={`/org/${type}/${id}/board?tab=meetings`} label={t("meetings")} tab={null} />
      <Flash msg={sp.msg} />
      <Link href={`${path}/print`} className="btn-secondary self-start">{te("minutesPdf")}</Link>

      {admin && (
        <form action={inviteMeeting} className="card flex flex-wrap items-center justify-between gap-2 text-sm">
          <input type="hidden" name="meeting_id" value={m.id} />
          {back}
          <span className="text-slate-600">{m.invited_at ? t("invitedOn", { date: format.dateTime(new Date(m.invited_at), { dateStyle: "medium" }) }) : t("inviteHelp")}</span>
          <button className="btn-secondary">{m.invited_at ? t("inviteAgain") : t("invite")}</button>
        </form>
      )}

      <section className="card flex flex-col gap-2 text-sm">
        <h2 className="font-semibold">{t("agenda")}</h2>
        <ol className="flex flex-col gap-3">
          {agenda.map((a, i) => (
            <li key={a.id} className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium">{i + 1}. {a.title}{a.presenter ? <span className="text-xs font-normal text-slate-500"> · {a.presenter}</span> : null}</span>
                {admin && (
                  <form action={deleteAgendaItem} data-confirm>
                    <input type="hidden" name="id" value={a.id} />
                    {back}
                    <button className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                  </form>
                )}
              </div>
              {admin ? (
                <form action={saveDecision} className="flex flex-col gap-1">
                  <input type="hidden" name="id" value={a.id} />
                  {back}
                  <textarea name="decision" rows={2} className="input" defaultValue={a.decision ?? ""} placeholder={t("decisionPlaceholder")} aria-label={t("decision")} />
                  <button className="self-start text-xs text-brand hover:underline">{t("save")}</button>
                </form>
              ) : (
                a.decision && <p className="whitespace-pre-line text-slate-700">{a.decision}</p>
              )}
            </li>
          ))}
        </ol>
        {admin && (
          <form action={addAgendaItem} className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
            <input type="hidden" name="meeting_id" value={m.id} />
            {back}
            <input name="title" required className="input min-w-48 flex-1" placeholder={t("agendaItem")} aria-label={t("agendaItem")} />
            <input name="presenter" className="input w-36" placeholder={t("presenter")} aria-label={t("presenter")} />
            <button className="btn-secondary">{t("add")}</button>
          </form>
        )}
      </section>

      {people.length > 0 && (
        <form action={saveAttendance} className="card flex flex-col gap-2 text-sm">
          <input type="hidden" name="meeting_id" value={m.id} />
          {back}
          <h2 className="font-semibold">{t("attendance")}</h2>
          {people.map((p) => (
            <div key={p.user_id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{p.name} <span className="text-xs text-slate-500">{tf(p.function)}</span></span>
              <select name={`att:${p.user_id}`} defaultValue={attendance.get(p.user_id) ?? ""} disabled={!admin} className="input py-1" aria-label={p.name}>
                <option value="">–</option>
                <option value="present">{t("present")}</option>
                <option value="excused">{t("excused")}</option>
                <option value="absent">{t("absent")}</option>
              </select>
            </div>
          ))}
          {admin && <button className="btn-secondary self-start">{t("save")}</button>}
        </form>
      )}

      <section className="card flex flex-col gap-2 text-sm">
        <h2 className="font-semibold">{t("openActions")}</h2>
        <ul className="list-disc pl-5">
          {((actions ?? []) as { id: string; title: string; owner: string | null; due_date: string | null; status: string }[]).map((a) => (
            <li key={a.id}>{a.title}{a.owner ? ` (${a.owner})` : ""}{a.due_date ? ` · ${format.dateTime(dayDate(a.due_date), { dateStyle: "medium" })}` : ""}</li>
          ))}
        </ul>
        <form action={addAction} className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
          <input type="hidden" name="org_type" value={type} />
          <input type="hidden" name="org_id" value={id} />
          <input type="hidden" name="meeting_id" value={m.id} />
          {back}
          <input name="title" required className="input min-w-48 flex-1" placeholder={t("action")} aria-label={t("action")} />
          {people.length > 0 ? (
            <select name="owner_user_id" defaultValue="" className="input w-44" aria-label={t("owner")}>
              <option value="">{t("owner")}</option>
              {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
            </select>
          ) : (
            <input name="owner" className="input w-32" placeholder={t("owner")} aria-label={t("owner")} />
          )}
          <input name="due_date" type="date" className="input" aria-label={t("due")} />
          <button className="btn-secondary">{t("add")}</button>
        </form>
        <Link href={`/org/${type}/${id}/board?tab=actions`} className="text-xs text-brand">{t("allActions")}</Link>
      </section>

      {admin ? (
        <form action={saveMeeting} className="card flex flex-col gap-2 text-sm">
          <input type="hidden" name="meeting_id" value={m.id} />
          {back}
          <h2 className="font-semibold">{t("details")}</h2>
          <input name="title" required className="input" defaultValue={m.title} aria-label={t("title")} />
          <div className="flex flex-wrap gap-2">
            <input name="meeting_date" type="date" required className="input" defaultValue={m.meeting_date} aria-label={t("date")} />
            <input name="start_time" type="time" className="input" defaultValue={m.start_time?.slice(0, 5) ?? ""} aria-label={t("time")} />
            <input name="location" className="input flex-1" defaultValue={m.location ?? ""} placeholder={t("location")} aria-label={t("location")} />
          </div>
          <label className="flex flex-col gap-1">
            <span className="label">{t("notes")}</span>
            <textarea name="notes" rows={5} className="input" defaultValue={m.notes ?? ""} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="minutes_approved" defaultChecked={m.minutes_approved} /> {t("minutesApproved")}
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      ) : (
        m.notes && <section className="card whitespace-pre-line text-sm">{m.notes}</section>
      )}
      {admin && (
        <form action={deleteMeeting} data-confirm className="self-start">
          <input type="hidden" name="org_type" value={type} />
          <input type="hidden" name="org_id" value={id} />
          <input type="hidden" name="meeting_id" value={m.id} />
          <button className="text-sm text-red-700 hover:underline">{t("deleteMeeting")}</button>
        </form>
      )}
    </div>
  );
}
