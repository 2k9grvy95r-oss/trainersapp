import { getFormatter, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { dayDate } from "@/lib/volunteer";
import { submitApplication } from "./actions";

type Trial = { training_id: string; group_name: string; day: string; start_time: string | null; end_time: string | null; venue: string | null; free: number };

// Public page a club shares on its website: someone who wants to become a member leaves their
// details; the club's administration sees it under Club > Aanmeldingen (with a waiting list).
export default async function SignupPage({ params, searchParams }: PageProps<"/signup/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const t = await getTranslations("members");
  const supabase = await createClient();
  const { data } = /^[0-9a-f]{24}$/.test(token) ? await supabase.rpc("signup_form", { p_token: token }) : { data: null };
  const form = ((data ?? []) as { club: string; intro: string | null }[])[0];
  const sent = sp.msg === "applicationSent" || sp.msg === "trialSent";
  const to = await getTranslations("open");
  const format = await getFormatter();
  const { data: trialData } = form && !sent ? await supabase.rpc("signup_trainings", { p_token: token }) : { data: null };
  const trials = (trialData ?? []) as Trial[];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      <div className="flex justify-end"><LocalePicker /></div>
      {!form ? (
        <p className="card text-sm text-slate-600">{t("signupClosed")}</p>
      ) : (
        <>
          <div>
            <h1 className="page-title">{t("signupTitle", { club: form.club })}</h1>
            {form.intro && <p className="page-sub whitespace-pre-line">{form.intro}</p>}
          </div>
          <Flash msg={sp.msg} />
          {!sent && (
            <form action={submitApplication} className="card flex flex-col gap-2 text-sm">
              <input type="hidden" name="token" value={token} />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input name="first_name" required maxLength={80} className="input" placeholder={t("firstName")} aria-label={t("firstName")} />
                <input name="last_name" required maxLength={80} className="input" placeholder={t("lastName")} aria-label={t("lastName")} />
              </div>
              <input name="birth_year" type="number" min={1900} max={2100} className="input" placeholder={t("birthYear")} aria-label={t("birthYear")} />
              <input name="email" type="email" required maxLength={200} className="input" placeholder={t("email")} aria-label={t("email")} />
              <input name="phone" maxLength={40} className="input" placeholder={t("phone")} aria-label={t("phone")} />
              {trials.length > 0 && (
                <fieldset className="flex flex-col gap-1 rounded-lg bg-sky-50 p-3">
                  <legend className="float-left mb-1 w-full font-semibold">{to("tryTitle")}</legend>
                  <p className="mb-1 text-xs text-slate-600">{to("tryHelp")}</p>
                  <label className="flex min-h-9 items-center gap-2"><input type="radio" name="training" value="" defaultChecked />{to("tryLater")}</label>
                  {trials.map((x) => (
                    <label key={x.training_id} className="flex min-h-9 items-start gap-2 py-1">
                      <input type="radio" name="training" value={x.training_id} className="mt-1" />
                      <span>
                        <span className="font-medium">{day(x.day)}{x.start_time && `, ${x.start_time.slice(0, 5)}`}{x.end_time && ` – ${x.end_time.slice(0, 5)}`}</span>
                        <span className="block text-xs text-slate-600">{[x.group_name, x.venue, to("placesLeft", { count: x.free })].filter(Boolean).join(" · ")}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              <textarea name="wish" maxLength={1000} rows={3} className="input" placeholder={t("wish")} aria-label={t("wish")} />
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" name="consent" required className="mt-0.5" />
                {t("signupConsent", { club: form.club })}
              </label>
              <button className="btn-primary self-start">{t("send")}</button>
            </form>
          )}
        </>
      )}
    </main>
  );
}
