import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate } from "@/lib/volunteer";
import { brusselsToday } from "@/lib/live";
import { addCertificate, deleteCertificate } from "../../work-actions";

type Staff = { user_id: string; name: string; roles: string[]; last_issued: string | null };

// Follow-up of the criminal-record extract (model 2) of everyone who works with young players.
// Only the date of the extract is kept, never the document itself.
export default async function CertificatesPage({ params, searchParams }: PageProps<"/club/[club]/certificates">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/certificates`;
  const t = await getTranslations("work");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: allowed }, { data: staff }, { data: certs }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_check_integrity", { p_club: club }),
    supabase.rpc("club_staff", { p_club: club }),
    supabase.from("trainer_certificate").select("id, user_id, issued_on, note").eq("club_id", club).order("issued_on", { ascending: false }),
  ]);
  if (!clubRow || !allowed) notFound();
  const today = brusselsToday();
  const limit = `${Number(today.slice(0, 4)) - 3}${today.slice(4)}`;
  const list = (staff ?? []) as Staff[];
  const missing = list.filter((s) => !s.last_issued || s.last_issued < limit).length;
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", year: "numeric" });
  const back = <input type="hidden" name="back" value={path} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("certificates")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />
      <p className="text-xs text-slate-500">{t("certificatesHelp")}</p>
      <p className={`card text-sm font-semibold ${missing ? "text-amber-800" : "text-emerald-800"}`}>
        {missing ? t("certificatesMissing", { count: missing }) : t("certificatesOk")}
      </p>

      {list.map((s) => {
        const old = !s.last_issued || s.last_issued < limit;
        const mine = (certs ?? []).filter((c) => c.user_id === s.user_id);
        return (
          <section key={s.user_id} className="card flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{s.name}</span>
              <span className={`chip ${old ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                {s.last_issued ? t("issuedOn", { date: day(s.last_issued) }) : t("noCertificate")}
              </span>
            </div>
            <div className="text-xs text-slate-500">{s.roles.map((r) => t(`role.${r}`)).join(", ")}</div>
            {mine.length > 0 && (
              <ul className="text-xs text-slate-600">
                {mine.map((c) => (
                  <li key={c.id} className="flex items-center gap-2">
                    {day(c.issued_on)} {c.note && `· ${c.note}`}
                    <form action={deleteCertificate} data-confirm>
                      <input type="hidden" name="id" value={c.id} />
                      {back}
                      <button className="text-red-700 hover:underline">{t("delete")}</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <form action={addCertificate} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="club_id" value={club} />
              <input type="hidden" name="user_id" value={s.user_id} />
              {back}
              <label className="flex flex-col gap-1">
                <span className="label">{t("issuedLabel")}</span>
                <input type="date" name="issued_on" required max={today} className="input" />
              </label>
              <input name="note" maxLength={300} className="input flex-1" placeholder={t("certNote")} />
              <button className="btn-secondary">{t("add")}</button>
            </form>
          </section>
        );
      })}
      {!list.length && <p className="card text-sm text-slate-600">{t("noStaff")}</p>}
    </div>
  );
}
