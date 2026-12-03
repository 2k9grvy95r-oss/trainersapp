import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { createClub } from "../clubs/actions";
import { clearTabtCredentials, saveTabtCredentials } from "./actions";

type Province = { id: string; name: string; wing: { code: string } | null };
type Club = { id: string; name: string; city: string | null; tabt_code: string | null; province_id: string; active: boolean };

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const { msg } = await searchParams;
  const t = await getTranslations("admin");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const [{ data: provinces }, { data: clubs }, { data: settings }] = await Promise.all([
    supabase.from("province").select("id, name, wing(code)").order("name"),
    supabase.from("club").select("id, name, city, tabt_code, province_id, active").order("name"),
    supabase.from("app_setting").select("key, value").in("key", ["tabt_account", "tabt_password_set_at"]),
  ]);
  const setting = (key: string) => settings?.find((s) => s.key === key)?.value ?? null;
  const tabtAccount = setting("tabt_account");
  const tabtPasswordSet = !!setting("tabt_password_set_at");
  const byProvince = new Map<string, Club[]>();
  for (const c of (clubs ?? []) as Club[]) {
    byProvince.set(c.province_id, [...(byProvince.get(c.province_id) ?? []), c]);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <Flash msg={msg} />

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("newClub")}</h2>
        <form action={createClub} className="grid gap-2 sm:grid-cols-2">
          <input name="name" required placeholder={t("clubName")} aria-label={t("clubName")} className="input" />
          <select name="province_id" required aria-label={t("province")} className="input" defaultValue="">
            <option value="" disabled>
              {t("province")}
            </option>
            {((provinces ?? []) as unknown as Province[]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.wing?.code} · {p.name}
              </option>
            ))}
          </select>
          <input name="city" placeholder={t("city")} aria-label={t("city")} className="input" />
          <input name="tabt_code" placeholder={t("tabtCode")} aria-label={t("tabtCode")} className="input" />
          <button className="btn-primary sm:col-span-2">{t("create")}</button>
        </form>
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("tabt")}</h2>
        <p className="text-sm text-slate-600">{t("tabtHelp")}</p>
        <p className="text-sm">
          {tabtAccount
            ? t("tabtStatus", { account: tabtAccount, password: tabtPasswordSet ? t("tabtPasswordSet") : t("tabtPasswordMissing") })
            : t("tabtNone")}
        </p>
        <form action={saveTabtCredentials} className="grid gap-2 sm:grid-cols-2">
          <input
            name="account"
            required
            defaultValue={tabtAccount ?? ""}
            autoComplete="off"
            placeholder={t("tabtAccount")}
            aria-label={t("tabtAccount")}
            className="input"
          />
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder={tabtPasswordSet ? t("tabtPasswordKeep") : t("tabtPassword")}
            aria-label={t("tabtPassword")}
            className="input"
          />
          <button className="btn-primary sm:col-span-2">{t("tabtSave")}</button>
        </form>
        {tabtAccount && (
          <form action={clearTabtCredentials}>
            <button className="text-sm text-red-700 hover:underline">{t("tabtClear")}</button>
          </form>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t("clubs", { count: clubs?.length ?? 0 })}</h2>
        {((provinces ?? []) as unknown as Province[])
          .filter((p) => byProvince.has(p.id))
          .map((p) => (
            <div key={p.id} className="card">
              <h3 className="mb-2 text-sm font-semibold text-slate-600">
                {p.wing?.code} · {p.name}
              </h3>
              <ul className="flex flex-col divide-y divide-slate-100">
                {byProvince.get(p.id)!.map((c) => (
                  <li key={c.id}>
                    <Link href={`/clubs/${c.id}`} className="flex justify-between gap-2 py-2 hover:text-brand">
                      <span>{c.name}</span>
                      <span className="text-sm text-slate-500">{[c.tabt_code, c.city].filter(Boolean).join(" · ")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        {!clubs?.length && <p className="card text-slate-600">{t("noClubs")}</p>}
      </section>
    </div>
  );
}
