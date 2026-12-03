import { getFormatter, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { LocalePicker } from "@/components/locale-picker";
import { submitConsent } from "./actions";

type Row = {
  player_first_name: string;
  club_name: string;
  guardian_name: string;
  expires_at: string;
  privacy_version: number;
  consent_type: string;
  granted: boolean;
};

// Page a parent opens from the e-mail: consent per item, without an account.
export default async function ConsentPage({ params }: PageProps<"/consent/[token]">) {
  const { token } = await params;
  const t = await getTranslations("consentPage");
  const tc = await getTranslations("consentTypes");
  const format = await getFormatter();
  const supabase = await createClient();
  const { data } = await supabase.rpc("consent_invitation_info", { p_token: token });
  const rows = (data ?? []) as Row[];

  const first = rows[0];

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {!first ? (
        <p className="card text-slate-700">{t("invalid")}</p>
      ) : (
        <form action={submitConsent} className="card flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <p>
            {t("intro", { guardian: first.guardian_name, child: first.player_first_name, club: first.club_name })}
          </p>
          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li key={r.consent_type}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" name={r.consent_type} defaultChecked={r.granted} className="mt-1" />
                  <span>
                    <span className="font-medium">{tc(r.consent_type)}</span>
                    <span className="block text-xs text-slate-500">{tc(`${r.consent_type}_help`)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">
            {t("footer", {
              version: first.privacy_version,
              date: format.dateTime(new Date(first.expires_at), { dateStyle: "medium" }),
            })}
          </p>
          <button className="btn-primary">{t("confirm")}</button>
        </form>
      )}
      <LocalePicker />
    </main>
  );
}
