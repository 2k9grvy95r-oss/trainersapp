import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { createClub } from "../clubs/actions";

type Province = { id: string; name: string; wing: { code: string } | null };
type Club = { id: string; name: string; city: string | null; tabt_code: string | null; province_id: string; active: boolean };

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const { msg } = await searchParams;
  const t = await getTranslations("admin");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const [{ data: provinces }, { data: clubs }] = await Promise.all([
    supabase.from("province").select("id, name, wing(code)").order("name"),
    supabase.from("club").select("id, name, city, tabt_code, province_id, active").order("name"),
  ]);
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
