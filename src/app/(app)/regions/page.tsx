import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

type Region = { kind: "province" | "wing"; id: string; name: string; wing_name: string | null; can_manage: boolean };

// Provinces and wings the user works in (admin: all of them).
export default async function RegionsPage() {
  const t = await getTranslations("regions");
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("my_regions");
  const regions = (data ?? []) as Region[];
  const wings = regions.filter((r) => r.kind === "wing");
  const provinces = regions.filter((r) => r.kind === "province");

  const list = (items: Region[]) => (
    <ul className="flex flex-col divide-y divide-slate-100">
      {items.map((r) => (
        <li key={r.id}>
          <Link href={`/regions/${r.kind}/${r.id}`} className="flex justify-between gap-2 py-2 hover:text-brand">
            <span className="font-medium">{r.name}</span>
            {r.wing_name && <span className="text-sm text-slate-500">{r.wing_name}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      {!regions.length && <p className="card text-slate-600">{t("none")}</p>}
      {!!wings.length && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("wings")}</h2>
          {list(wings)}
        </section>
      )}
      {!!provinces.length && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("provinces")}</h2>
          {list(provinces)}
        </section>
      )}
    </div>
  );
}
