import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { RouteLink } from "@/components/route-link";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate, euro } from "@/lib/volunteer";
import { brusselsToday } from "@/lib/live";
import { CampFields } from "@/components/camp-fields";
import { answerCamp, saveCamp } from "../club/work-actions";

type MyCamp = {
  camp_id: string; title: string; details: string | null; starts_on: string; ends_on: string; location: string | null;
  price_cents: number; deadline: string | null; organiser: string; player_id: string; player: string; status: string;
  reference: string | null; paid_at: string | null; iban: string | null; account_name: string | null; paid_cents: number;
};
type Org = { org_kind: "club" | "province" | "wing"; org_id: string; name: string };

// Camps and stages: those I (or my children) are invited to, and, for organisers
// (club, province or wing), the camps they run.
export default async function CampsPage({ searchParams }: PageProps<"/camps">) {
  const sp = await searchParams;
  const t = await getTranslations("work");
  const te = await getTranslations("clubExtra");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();

  const [{ data: mine }, { data: orgsData }] = await Promise.all([supabase.rpc("my_camps"), supabase.rpc("my_camp_orgs")]);
  const orgs = (orgsData ?? []) as Org[];
  const { data: managed } = orgs.length
    ? await supabase
        .from("camp")
        .select("id, title, org_kind, org_id, starts_on, ends_on, camp_participant(status), camp_guest(status)")
        .in("org_id", orgs.map((o) => o.org_id))
        .gte("ends_on", new Date(dayDate(brusselsToday()).getTime() - 60 * 86400000).toISOString().slice(0, 10))
        .order("starts_on")
    : { data: [] };
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short" });
  const camps = (mine ?? []) as MyCamp[];
  const orgName = (kind: string, id: string) => orgs.find((o) => o.org_kind === kind && o.org_id === id)?.name ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("camps")}</h1>
        <p className="page-sub">{t("campsSub")}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("myCamps")}</h2>
        {!camps.length && <p className="card text-sm text-slate-600">{t("noCamps")}</p>}
        {camps.map((c) => (
          <article key={`${c.camp_id}-${c.player_id}`} id={`c${c.camp_id}`} className="card flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">{c.title}</h3>
              <span className="text-xs text-slate-500">{c.organiser}</span>
            </div>
            <div className="text-slate-600">
              {day(c.starts_on)}
              {c.ends_on !== c.starts_on && ` – ${day(c.ends_on)}`}
              {c.location && ` · ${c.location}`}
              {c.price_cents > 0 && ` · ${euro(c.price_cents, locale)}`} <RouteLink to={c.location} />
            </div>
            {c.details && <p className="whitespace-pre-line text-slate-700">{c.details}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{c.player}</span>
              <span className={`chip ${c.status === "registered" ? "bg-emerald-100 text-emerald-800" : c.status === "waitlist" ? "bg-amber-100 text-amber-800" : ""}`}>
                {t(`status.${c.status}`)}
              </span>
              {c.deadline && <span className="text-xs text-slate-500">{t("deadline", { date: day(c.deadline) })}</span>}
            </div>
            {c.status === "registered" && c.price_cents > 0 && c.reference && (
              <p className="rounded bg-slate-50 p-2 text-xs">
                {c.paid_at
                  ? t("paid")
                  : t("payCamp", { amount: euro(c.price_cents - c.paid_cents, locale), iban: c.iban ?? "—", name: c.account_name ?? c.organiser, ref: c.reference })}
                {!c.paid_at && c.paid_cents > 0 && <span className="block font-semibold">{te("alreadyPaid", { amount: euro(c.paid_cents, locale) })}</span>}
              </p>
            )}
            {c.status !== "cancelled" && (
              <form action={answerCamp} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="camp_id" value={c.camp_id} />
                <input type="hidden" name="player_id" value={c.player_id} />
                <input name="note" maxLength={500} className="input flex-1" placeholder={t("notePlaceholder")} />
                {c.status !== "registered" && c.status !== "waitlist" && (
                  <button name="yes" value="1" className="btn-primary">{t("register")}</button>
                )}
                {c.status !== "declined" && <button name="yes" value="0" className="btn-secondary">{t("decline")}</button>}
              </form>
            )}
          </article>
        ))}
      </section>

      {orgs.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("organise")}</h2>
          {(managed ?? []).map((c) => {
            const reg = [...c.camp_participant, ...c.camp_guest].filter((p) => p.status === "registered").length;
            const inv = c.camp_participant.filter((p) => p.status === "invited").length;
            return (
              <Link key={c.id} href={`/camps/${c.id}`} className="card flex flex-wrap items-baseline justify-between gap-2 text-sm hover:bg-slate-50">
                <span className="font-semibold">{c.title}</span>
                <span className="text-xs text-slate-500">
                  {orgName(c.org_kind, c.org_id)} · {day(c.starts_on)} · {t("counts", { reg, inv })}
                </span>
              </Link>
            );
          })}
          <details className="card text-sm">
            <summary className="cursor-pointer font-semibold">{t("newCamp")}</summary>
            <form action={saveCamp} className="mt-2 flex flex-col gap-2">
              <label className="flex flex-col gap-1">
                <span className="label">{t("organiser")}</span>
                <select name="org" className="input" required>
                  {orgs.map((o) => (
                    <option key={o.org_id} value={`${o.org_kind}:${o.org_id}`}>
                      {o.name} ({t(`kind.${o.org_kind}`)})
                    </option>
                  ))}
                </select>
              </label>
              <CampFields t={t} />
              <button className="btn-primary self-start">{t("create")}</button>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
