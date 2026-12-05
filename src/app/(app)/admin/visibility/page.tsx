import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { saveVisibility } from "./actions";
import { AREAS, LEVELS, OWN_ONLY, VIS_ROLES } from "./matrix";

type Row = { role: string; area: string; level: string };

// Admin: per profile (role) how far each part of the app reaches.
export default async function VisibilityPage({ searchParams }: PageProps<"/admin/visibility">) {
  const sp = await searchParams;
  const t = await getTranslations("profileVisibility");
  const tr = await getTranslations("roles");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();
  const { data } = await supabase.from("profile_visibility").select("role, area, level");
  const level = (role: string, area: string) =>
    ((data ?? []) as Row[]).find((r) => r.role === role && r.area === area)?.level ?? "scope";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className="text-sm text-brand hover:underline">
          ← {t("back")}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("help")}</p>
      </div>
      <Flash msg={sp.msg} />
      <ul className="card flex flex-col gap-1 text-sm text-slate-600">
        <li><b>{t("level_none")}</b>: {t("level_none_help")}</li>
        <li><b>{t("level_own")}</b>: {t("level_own_help")}</li>
        <li><b>{t("level_scope")}</b>: {t("level_scope_help")}</li>
      </ul>
      <form action={saveVisibility} className="flex flex-col gap-3">
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                <th className="p-2">{t("profile")}</th>
                {AREAS.map((a) => (
                  <th key={a} className="p-2">{t(`area_${a}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {VIS_ROLES.map((role) => (
                <tr key={role} className="border-b border-slate-100 last:border-0">
                  <td className="p-2 font-medium">{tr(role)}</td>
                  {AREAS.map((area) => (
                    <td key={area} className="p-1">
                      <select
                        name={`${role}.${area}`}
                        defaultValue={level(role, area)}
                        aria-label={`${tr(role)} – ${t(`area_${area}`)}`}
                        className="w-full rounded-md border border-slate-300 bg-white px-1 py-1 text-xs"
                      >
                        {LEVELS.filter((l) => l !== "scope" || !OWN_ONLY.has(role)).map((l) => (
                          <option key={l} value={l}>
                            {t(`level_${l}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="p-2 font-medium">{tr("admin")}</td>
                <td colSpan={AREAS.length} className="p-2 text-xs text-slate-500">{t("adminAll")}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">{t("note")}</p>
        <button className="btn-primary self-start">{t("save")}</button>
      </form>
    </div>
  );
}
