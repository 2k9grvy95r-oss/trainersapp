import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { RouteLink } from "@/components/route-link";
import { dayDate, euro } from "@/lib/volunteer";
import { cancelGuest, registerGuest } from "./actions";

export const metadata: Metadata = { referrer: "no-referrer" };

type Camp = {
  title: string; details: string | null; starts_on: string; ends_on: string; location: string | null; price_cents: number; deadline: string | null;
  organiser: string; free: number | null; closed: boolean;
};
type Guest = { name: string; status: string; reference: string; paid_at: string | null; open_cents: number; iban: string | null; account_name: string | null; camp: string };

// A camp for everybody, also without an account: the details, the form, and afterwards the own registration (?g=).
export default async function PublicCampPage({ params, searchParams }: PageProps<"/camp/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const guestToken = typeof sp.g === "string" && /^[0-9a-f]{32}$/.test(sp.g) ? sp.g : null;
  const t = await getTranslations("open");
  const tm = await getTranslations("members");
  const tw = await getTranslations("work");
  const format = await getFormatter();
  const locale = await getLocale();
  const supabase = await createClient();
  const [{ data: campData }, { data: guestData }] = await Promise.all([
    /^[0-9a-f]{24}$/.test(token) ? supabase.rpc("camp_public", { p_token: token }) : Promise.resolve({ data: null }),
    guestToken ? supabase.rpc("camp_guest_info", { p_guest: guestToken }) : Promise.resolve({ data: null }),
  ]);
  const camp = campData as Camp | null;
  const guest = guestData && (guestData as Guest).camp === token ? (guestData as Guest) : null;
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      <div className="flex justify-end"><LocalePicker /></div>
      {!camp ? (
        <p className="card text-sm text-slate-600">{t("campGone")}</p>
      ) : (
        <>
          <div>
            <h1 className="page-title">{camp.title}</h1>
            <p className="page-sub">{camp.organiser}</p>
          </div>
          <section className="card flex flex-col gap-1 text-sm">
            <p className="font-semibold">{day(camp.starts_on)}{camp.ends_on !== camp.starts_on && ` – ${day(camp.ends_on)}`}</p>
            {camp.location && <p>{camp.location} <RouteLink to={camp.location} /></p>}
            {camp.price_cents > 0 && <p>{euro(camp.price_cents, locale)}</p>}
            {camp.deadline && <p className="text-slate-600">{tw("deadline", { date: day(camp.deadline) })}</p>}
            {camp.details && <p className="mt-1 whitespace-pre-line text-slate-700">{camp.details}</p>}
          </section>
          <Flash msg={sp.msg} />
          {guest ? (
            <section className="card flex flex-col gap-2 text-sm">
              <h2 className="font-semibold">{guest.name}</h2>
              <p className={`rounded-lg px-3 py-2 ${guest.status === "registered" ? "bg-emerald-50 text-emerald-900" : guest.status === "waitlist" ? "bg-amber-50 text-amber-900" : "bg-slate-100"}`} role="status">
                {t(`guest_${guest.status}`)}
              </p>
              {guest.status === "registered" && camp.price_cents > 0 && (
                guest.open_cents === 0 ? <p className="text-emerald-700">{tw("paid")}</p> : (
                  <p className="rounded-lg bg-slate-50 p-3">{!guest.iban ? t("payLater", { amount: euro(guest.open_cents, locale) }) : tw("payCamp", { amount: euro(guest.open_cents, locale), iban: guest.iban, name: guest.account_name ?? camp.organiser, ref: guest.reference })}</p>
                )
              )}
              {guest.status !== "cancelled" && <p className="text-xs text-slate-500">{t("guestMail")}</p>}
              {guest.status !== "cancelled" && (
                <details>
                  <summary className="cursor-pointer text-red-700">{t("guestCancel")}</summary>
                  <form action={cancelGuest} className="mt-2">
                    <input type="hidden" name="token" value={token} />
                    <input type="hidden" name="guest" value={guestToken!} />
                    <button className="rounded-lg bg-red-700 px-3 py-1 font-semibold text-white">{t("guestCancelYes")}</button>
                  </form>
                </details>
              )}
            </section>
          ) : camp.closed ? (
            <p className="card text-sm text-slate-600">{t("campClosed")}</p>
          ) : (
            <form action={registerGuest} className="card flex flex-col gap-2 text-sm">
              <h2 className="font-semibold">{t("campRegister")}</h2>
              {camp.free != null && <p className={camp.free ? "text-slate-600" : "font-medium text-amber-800"}>{camp.free ? t("placesLeft", { count: camp.free }) : t("campFull")}</p>}
              <input type="hidden" name="token" value={token} />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input name="first_name" required maxLength={80} className="input" placeholder={tm("firstName")} aria-label={tm("firstName")} />
                <input name="last_name" required maxLength={80} className="input" placeholder={tm("lastName")} aria-label={tm("lastName")} />
              </div>
              <input name="birth_year" type="number" min={1900} max={2100} className="input" placeholder={tm("birthYear")} aria-label={tm("birthYear")} />
              <input name="email" type="email" required maxLength={200} className="input" placeholder={t("guestEmail")} aria-label={t("guestEmail")} />
              <input name="phone" maxLength={40} className="input" placeholder={tm("phone")} aria-label={tm("phone")} />
              <input name="club" maxLength={120} className="input" placeholder={t("guestClub")} aria-label={t("guestClub")} />
              <textarea name="note" maxLength={500} rows={2} className="input" placeholder={t("guestNote")} aria-label={t("guestNote")} />
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" name="consent" required className="mt-0.5" />
                {t("guestConsent", { organiser: camp.organiser })}
              </label>
              <button className="btn-primary self-start">{t("campRegister")}</button>
            </form>
          )}
        </>
      )}
    </main>
  );
}
