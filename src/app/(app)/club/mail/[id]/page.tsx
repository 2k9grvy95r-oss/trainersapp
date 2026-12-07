import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";

// One club mailing, readable by everyone who received it (and the club administration).
export default async function MailPage({ params }: PageProps<"/club/mail/[id]">) {
  const { id } = await params;
  const t = await getTranslations("members");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: m } = /^[0-9a-f-]{36}$/.test(id)
    ? await supabase.from("club_mailing").select("subject, body, sent_at, created_at, club:club_id(name)").eq("id", id).maybeSingle()
    : { data: null };
  if (!m) notFound();
  const club = (m.club as unknown as { name: string } | null)?.name ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{m.subject}</h1>
        <p className="page-sub">{club} · {format.dateTime(new Date(m.sent_at ?? m.created_at), { day: "numeric", month: "long", year: "numeric" })}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <article className="card whitespace-pre-line text-sm">{m.body}</article>
    </div>
  );
}
