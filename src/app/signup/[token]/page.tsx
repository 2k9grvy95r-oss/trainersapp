import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { submitApplication } from "./actions";

// Public page a club shares on its website: someone who wants to become a member leaves their
// details; the club's administration sees it under Club > Aanmeldingen (with a waiting list).
export default async function SignupPage({ params, searchParams }: PageProps<"/signup/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const t = await getTranslations("members");
  const supabase = await createClient();
  const { data } = /^[0-9a-f]{24}$/.test(token) ? await supabase.rpc("signup_form", { p_token: token }) : { data: null };
  const form = ((data ?? []) as { club: string; intro: string | null }[])[0];
  const sent = sp.msg === "applicationSent";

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
