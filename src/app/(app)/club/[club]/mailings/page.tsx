import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { deleteMailing, saveMailing, sendMailing } from "../../actions";

type Mailing = { id: string; subject: string; body: string; tag_ids: string[]; with_parents: boolean; created_at: string; sent_at: string | null; recipients: number | null };

// Mailings (as the e-mail campaigns in Ledenbeheer): a message to all members or to members with
// certain tags. It arrives as a notification and an e-mail, and stays readable in the app.
export default async function MailingsPage({ params, searchParams }: PageProps<"/club/[club]/mailings">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/mailings`;
  const t = await getTranslations("members");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: tags }, { data: mailingsData }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_tag").select("id, name").eq("club_id", club).order("name"),
    supabase.from("club_mailing").select("id, subject, body, tag_ids, with_parents, created_at, sent_at, recipients").eq("club_id", club).order("created_at", { ascending: false }).limit(50),
  ]);
  if (!clubRow || !admin) notFound();
  const mailings = (mailingsData ?? []) as Mailing[];
  const tagName = new Map((tags ?? []).map((x) => [x.id, x.name]));
  const back = <input type="hidden" name="back" value={path} />;
  const when = (d: string) => format.dateTime(new Date(d), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("mailings")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <form action={saveMailing} className="card flex flex-col gap-2 text-sm">
        <input type="hidden" name="club_id" value={club} />
        {back}
        <h2 className="section-title">{t("newMailing")}</h2>
        <input name="subject" required maxLength={150} className="input" placeholder={t("subject")} aria-label={t("subject")} />
        <textarea name="body" required maxLength={10000} rows={6} className="input" placeholder={t("body")} aria-label={t("body")} />
        <div className="flex flex-col gap-1">
          <span className="label">{t("audience")}</span>
          {(tags ?? []).length ? (
            <div className="flex flex-wrap gap-3">
              {(tags ?? []).map((tag) => (
                <label key={tag.id} className="flex items-center gap-1">
                  <input type="checkbox" name="tag" value={tag.id} />
                  {tag.name}
                </label>
              ))}
            </div>
          ) : null}
          <span className="text-xs text-slate-500">{t("audienceHelp")}</span>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="with_parents" defaultChecked />
          {t("withParents")}
        </label>
        <div className="flex flex-wrap gap-2">
          <button name="send" value="0" className="btn-secondary">{t("saveDraft")}</button>
          <button name="send" value="1" className="btn-primary">{t("sendNow")}</button>
        </div>
      </form>

      {mailings.map((m) => (
        <section key={m.id} className="card flex flex-col gap-1 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <Link href={`/club/mail/${m.id}`} className="font-semibold text-brand">{m.subject}</Link>
            <span className="text-xs text-slate-500">
              {m.sent_at ? t("sentTo", { count: m.recipients ?? 0, when: when(m.sent_at) }) : t("draft")}
            </span>
          </div>
          <div className="text-xs text-slate-500">
            {m.tag_ids.length ? m.tag_ids.map((id) => tagName.get(id) ?? "?").join(", ") : t("allMembers")}
            {m.with_parents ? ` · ${t("plusParents")}` : ""}
          </div>
          {!m.sent_at && (
            <div className="flex gap-2">
              <form action={sendMailing}>
                <input type="hidden" name="id" value={m.id} />
                {back}
                <button className="chip bg-emerald-600 text-white">{t("sendNow")}</button>
              </form>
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
