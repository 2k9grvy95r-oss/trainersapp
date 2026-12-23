import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate, todayBrussels } from "@/lib/volunteer";
import { acceptApplication, saveSignupSettings, setApplicationStatus } from "../../actions";

type Application = {
  id: string; first_name: string; last_name: string; birth_year: number | null; email: string; phone: string | null;
  wish: string | null; status: string; staff_note: string | null; created_at: string; player_id: string | null;
  trial_came: boolean | null; trial: { id: string; date: string; start_time: string | null; training_group: { name: string } | null } | null;
};
const STATUSES = ["new", "waitlist", "invited", "accepted", "rejected"] as const;

// Aanmeldingen (as in Ledenbeheer): the public sign-up link for the club's website and the
// list of people who want to join, with a waiting list in order of arrival.
export default async function ApplicationsPage({ params, searchParams }: PageProps<"/club/[club]/applications">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/applications`;
  const t = await getTranslations("members");
  const te = await getTranslations("clubExtra");
  const to = await getTranslations("open");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: signup }, { data: appsData }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_signup").select("token, open, intro, welcome").eq("club_id", club).maybeSingle(),
    supabase
      .from("member_application")
      .select("id, first_name, last_name, birth_year, email, phone, wish, status, staff_note, created_at, player_id, trial_came, trial:trial_training_id(id, date, start_time, training_group(name))")
      .eq("club_id", club)
      .order("created_at"),
  ]);
  if (!clubRow || !admin) notFound();
  const apps = (appsData ?? []) as unknown as Application[];
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const back = <input type="hidden" name="back" value={path} />;
  const thisYear = Number(todayBrussels().slice(0, 4));
  let waitPos = 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("applications")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <form action={saveSignupSettings} className="card flex flex-col gap-2 text-sm">
        <input type="hidden" name="club_id" value={club} />
        {back}
        <label className="flex items-center gap-2">
          <input type="checkbox" name="open" defaultChecked={signup?.open ?? false} />
          {t("signupOpen")}
        </label>
        <textarea name="intro" rows={3} maxLength={2000} className="input" defaultValue={signup?.intro ?? ""} placeholder={t("signupIntro")} aria-label={t("signupIntro")} />
        <textarea name="welcome" rows={4} maxLength={4000} className="input" defaultValue={signup?.welcome ?? ""} placeholder={te("welcomeText")} aria-label={te("welcomeText")} />
        {signup?.token && (
          <p className="break-all text-xs text-slate-600">
            {t("signupLink")} <span className="font-mono">{origin}/signup/{signup.token}</span>
          </p>
        )}
        <p className="text-xs text-slate-500">{to("trialHint")}</p>
        <button className="btn-primary self-start">{t("save")}</button>
      </form>

      {STATUSES.map((s) => {
        const rows = apps.filter((a) => a.status === s);
        if (!rows.length) return null;
        return (
          <section key={s} className="flex flex-col gap-2">
            <h2 className="section-title">{t(`status_${s}`)} ({rows.length})</h2>
            {rows.map((a) => (
              <div key={a.id} className="card flex flex-col gap-2 text-sm">
              <form action={setApplicationStatus} className="flex flex-col gap-1">
                <input type="hidden" name="id" value={a.id} />
                {back}
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">
                    {s === "waitlist" ? `${++waitPos}. ` : ""}{a.first_name} {a.last_name}{a.birth_year ? ` (${a.birth_year})` : ""}
                  </span>
                  <span className="text-xs text-slate-500">{format.dateTime(new Date(a.created_at), { day: "numeric", month: "short", year: "numeric" })}</span>
                </div>
                <div className="text-xs text-slate-600">
                  <a href={`mailto:${a.email}`} className="text-brand">{a.email}</a>{a.phone ? ` · ${a.phone}` : ""}
                </div>
                {a.trial && (
                  <Link href={`/trainings/${a.trial.id}`} className="self-start rounded-lg bg-sky-50 px-2 py-1 text-xs font-medium text-sky-900">
                    {to("trialLine", { group: a.trial.training_group?.name ?? "", date: format.dateTime(dayDate(a.trial.date), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }), time: a.trial.start_time?.slice(0, 5) ?? "" })}
                    {a.trial_came != null && ` · ${to(a.trial_came ? "came" : "notCame")}`}
                  </Link>
                )}
                {a.wish && <p className="whitespace-pre-line text-xs text-slate-600">{a.wish}</p>}
                <input name="staff_note" className="input" defaultValue={a.staff_note ?? ""} placeholder={t("staffNote")} aria-label={t("staffNote")} />
                <div className="flex flex-wrap gap-1">
                  {STATUSES.filter((x) => x !== s && x !== "accepted").map((x) => (
                    <button key={x} name="status" value={x} className="chip">{t(`to_${x}`)}</button>
                  ))}
                  <button data-confirm name="status" value="delete" className="chip text-red-700">{t("delete")}</button>
                </div>
              </form>
              {a.player_id ? (
                <Link href={`/players/${a.player_id}`} className="self-start text-sm font-semibold text-brand hover:underline">{te("toMember")} →</Link>
              ) : s !== "rejected" && (
                <details className="border-t border-slate-100 pt-2">
                  <summary className="cursor-pointer font-semibold text-brand">{te("makeMember")}</summary>
                  <form action={acceptApplication} className="mt-2 flex flex-col gap-2">
                    <input type="hidden" name="id" value={a.id} />
                    {back}
                    <label className="flex flex-col gap-1">{te("birthDate")}<input type="date" name="birth_date" className="input" /></label>
                    <label className="flex items-center gap-2"><input type="checkbox" name="is_parent" className="peer" defaultChecked={!!a.birth_year && thisYear - a.birth_year < 18} />{te("isParent", { email: a.email })}</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input name="parent_first" className="input" placeholder={te("parentFirst")} aria-label={te("parentFirst")} />
                      <input name="parent_last" className="input" placeholder={te("parentLast")} aria-label={te("parentLast")} />
                    </div>
                    <label className="flex items-center gap-2"><input type="checkbox" name="mail" defaultChecked />{te("sendWelcome")}</label>
                    <button className="btn-primary self-start">{te("makeMember")}</button>
                  </form>
                </details>
              )}
              </div>
            ))}
          </section>
        );
      })}
      {apps.length === 0 && <p className="card text-sm text-slate-600">{t("noApplications")}</p>}
      <p className="text-xs text-slate-500">{t("applicationsHelp")}</p>
    </div>
  );
}
