import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { MEMBERSHIPS, type Membership } from "@/lib/member-status";
import { addDaysIso, todayBrussels } from "@/lib/volunteer";
import { deleteMailing, deleteMailingGroup, saveMailing, sendMailing, unplanMailing } from "../../year-actions";

type Readers = { tag_ids: string[]; group_ids: string[]; statuses: Membership[]; with_parents: boolean };
type Mailing = Readers & { id: string; subject: string; body: string; created_at: string; send_at: string | null; sent_at: string | null; recipients: number | null };
type Saved = Readers & { id: string; name: string; people: number };

// Mailings (as the e-mail campaigns in Ledenbeheer): a message to all members or to a part of them, now or
// later. It arrives as a notification and an e-mail, and stays readable in the app.
export default async function MailingsPage({ params, searchParams }: PageProps<"/club/[club]/mailings">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/mailings`;
  const t = await getTranslations("members");
  const ty = await getTranslations("clubYear");
  const ts = await getTranslations("memberStatus");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: tags }, { data: groups }, { data: savedData }, { data: mailingsData }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_tag").select("id, name").eq("club_id", club).order("name"),
    supabase.from("training_group").select("id, name, season!inner(is_current)").eq("club_id", club).eq("season.is_current", true).order("name"),
    supabase.rpc("club_mailing_groups", { p_club: club }),
    supabase.from("club_mailing").select("id, subject, body, tag_ids, group_ids, statuses, with_parents, created_at, send_at, sent_at, recipients")
      .eq("club_id", club).order("created_at", { ascending: false }).limit(50),
  ]);
  if (!clubRow || !admin) notFound();
  const mailings = (mailingsData ?? []) as Mailing[];
  const saved = (savedData ?? []) as Saved[];
  const names = new Map([...(tags ?? []), ...(groups ?? [])].map((x) => [x.id as string, x.name as string]));
  const readers = (r: Readers) =>
    ([...r.statuses.map((s) => ts(s)), ...[...r.tag_ids, ...r.group_ids].map((id) => names.get(id) ?? "?")].join(", ") || t("allMembers"))
    + (r.with_parents ? ` · ${t("plusParents")}` : "");
  const back = <input type="hidden" name="back" value={path} />;
  const when = (d: string) => format.dateTime(new Date(d), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const edit = mailings.find((m) => m.id === sp.edit && !m.sent_at);
  const inBrussels = (d: string, o: Intl.DateTimeFormatOptions, l: string) => new Intl.DateTimeFormat(l, { timeZone: "Europe/Brussels", ...o }).format(new Date(d));
  const ticks = (name: string, label: string, items: { id: string; name: string }[], on: string[] | undefined) => items.length > 0 && (
    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <legend className="text-xs font-medium text-slate-600">{label}</legend>
      {items.map((x) => (
        <label key={x.id} className="flex items-center gap-1">
          <input type="checkbox" name={name} value={x.id} defaultChecked={on?.includes(x.id)} />
          {x.name}
        </label>
      ))}
    </fieldset>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("mailings")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <form key={edit?.id ?? "new"} action={saveMailing} className="card flex flex-col gap-3 text-sm">
        <input type="hidden" name="club_id" value={club} />
        {edit && <input type="hidden" name="id" value={edit.id} />}
        <h2 className="section-title">{edit ? ty("editMailing") : t("newMailing")}</h2>
        <input name="subject" required maxLength={150} className="input" placeholder={t("subject")} aria-label={t("subject")} defaultValue={edit?.subject} />
        <textarea name="body" required maxLength={10000} rows={6} className="input" placeholder={t("body")} aria-label={t("body")} defaultValue={edit?.body} />
        <div className="flex flex-col gap-2">
          <span className="label">{t("audience")}</span>
          {saved.length > 0 && (
            <select name="saved" className="input" defaultValue="" aria-label={ty("savedGroup")}>
              <option value="">{ty("chooseBelow")}</option>
              {saved.map((g) => <option key={g.id} value={g.id}>{ty("savedOption", { name: g.name, count: g.people })}</option>)}
            </select>
          )}
          {ticks("status", ty("byStatus"), MEMBERSHIPS.map((m) => ({ id: m, name: ts(m) })), edit?.statuses)}
          {ticks("group", ty("byGroup"), (groups ?? []) as { id: string; name: string }[], edit?.group_ids)}
          {ticks("tag", t("tags"), tags ?? [], edit?.tag_ids)}
          <span className="text-xs text-slate-500">{ty("audienceHelp")}</span>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="with_parents" defaultChecked={edit?.with_parents ?? true} />
          {t("withParents")}
        </label>
        <input name="group_name" maxLength={80} className="input" placeholder={ty("saveGroup")} aria-label={ty("saveGroup")} />
        <div className="flex flex-wrap items-center gap-2">
          <button name="send" value="1" className="btn-primary">{t("sendNow")}</button>
          <button name="send" value="0" className="btn-secondary">{t("saveDraft")}</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span>{ty("sendOn")}</span>
          <input name="send_on" type="date" className="input py-1" min={todayBrussels()} aria-label={ty("sendDay")}
            defaultValue={edit?.send_at ? inBrussels(edit.send_at, {}, "en-CA") : addDaysIso(todayBrussels(), 1)} />
          <input name="send_time" type="time" className="input py-1" aria-label={ty("sendTime")}
            defaultValue={edit?.send_at ? inBrussels(edit.send_at, { hour: "2-digit", minute: "2-digit" }, "en-GB") : "09:00"} />
          <button name="send" value="plan" className="btn-secondary">{ty("plan")}</button>
        </div>
      </form>

      {saved.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-semibold">{ty("savedGroups")}</summary>
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {saved.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 py-2">
                <span><span className="font-medium">{ty("savedOption", { name: g.name, count: g.people })}</span><span className="block text-xs text-slate-500">{readers(g)}</span></span>
                <form action={deleteMailingGroup} data-confirm>
                  <input type="hidden" name="id" value={g.id} />
                  {back}
                  <button className="text-xs text-red-700" aria-label={t("deleteNamed", { name: g.name })}>×</button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}

      {mailings.map((m) => (
        <section key={m.id} className="card flex flex-col gap-1 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <Link href={`/club/mail/${m.id}`} className="font-semibold text-brand">{m.subject}</Link>
            <span className={`text-right text-xs ${m.send_at && !m.sent_at ? "font-semibold text-amber-800" : "text-slate-500"}`}>
              {m.sent_at ? t("sentTo", { count: m.recipients ?? 0, when: when(m.sent_at) }) : m.send_at ? ty("plannedFor", { when: when(m.send_at) }) : t("draft")}
            </span>
          </div>
          <div className="text-xs text-slate-500">{readers(m)}</div>
          {!m.sent_at && (
            <div className="flex flex-wrap gap-2">
              <form action={sendMailing}>
                <input type="hidden" name="id" value={m.id} />
                {back}
                <button className="chip bg-emerald-600 text-white">{t("sendNow")}</button>
              </form>
              <Link href={`${path}?edit=${m.id}`} className="chip">{ty("change")}</Link>
              {m.send_at && (
                <form action={unplanMailing}>
                  <input type="hidden" name="id" value={m.id} />
                  {back}
                  <button className="chip">{ty("unplan")}</button>
                </form>
              )}
              <form action={deleteMailing} data-confirm>
                <input type="hidden" name="id" value={m.id} />
                {back}
                <button className="chip text-red-700">{t("delete")}</button>
              </form>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
