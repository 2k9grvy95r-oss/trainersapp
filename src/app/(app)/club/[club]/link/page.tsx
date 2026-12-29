import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { siteUrl } from "@/lib/site";
import { revokeLinkKey } from "../../link-actions";
import { KeyForm } from "./key-form";

type Link = { id: string; label: string; created_at: string; last_seen_at: string | null; revoked_at: string | null };

// Keys with which the club's own Nextcloud reads and changes the club data. The link itself is
// managed in the Nextcloud.
export default async function ClubLinkPage({ params, searchParams }: PageProps<"/club/[club]/link">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/link`;
  const t = await getTranslations("clubLink");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: admin }, { data }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_link").select("id, label, created_at, last_seen_at, revoked_at").eq("club_id", club).is("revoked_at", null).order("created_at"),
  ]);
  if (!clubRow || !admin) notFound();
  const links = (data ?? []) as Link[];
  const when = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Brussels" });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />
      <section className="card flex flex-col gap-3 text-sm">
        <p>{t("help")}</p>
        <p className="text-xs text-slate-500">{t("address")} <code className="font-semibold select-all">{await siteUrl()}</code></p>
        <KeyForm club={club} labels={{ label: t("label"), create: t("create"), once: t("once"), error: t("error") }} />
      </section>
      {links.length > 0 && (
        <section className="card flex flex-col gap-2 text-sm">
          <h2 className="section-title">{t("active")}</h2>
          <ul className="flex flex-col divide-y divide-slate-100">
            {links.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{l.label}</span>
                  <span className="block text-xs text-slate-500">
                    {t("made", { date: when(l.created_at) })} · {l.last_seen_at ? t("seen", { date: when(l.last_seen_at) }) : t("never")}
                  </span>
                </span>
                <form action={revokeLinkKey} data-confirm>
                  <input type="hidden" name="id" value={l.id} />
                  <input type="hidden" name="back" value={path} />
                  <button className="text-xs text-red-700 hover:underline">{t("revoke")}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
