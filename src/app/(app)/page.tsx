import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext, TRAINING_ROLES } from "@/lib/context";

export default async function HomePage() {
  const t = await getTranslations("home");
  const tr = await getTranslations("roles");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const { data: profile } = await supabase.from("profile").select("full_name").eq("id", user!.id).single();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("welcome", { name: profile?.full_name ?? "" })}</h1>
      {current ? (
        <p className="text-slate-600">
          {t("actingAs", { role: tr(current.role), scope: current.scope_name })}
        </p>
      ) : (
        <div className="card">
          <p>{t("noRoles")}</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {current && TRAINING_ROLES.includes(current.role) && (
          <Link href="/trainings" className="card hover:border-brand">
            <h2 className="font-semibold">{t("myTrainings")}</h2>
            <p className="text-sm text-slate-600">{t("myTrainingsText")}</p>
          </Link>
        )}
        {current?.role === "admin" && (
          <Link href="/admin" className="card hover:border-brand">
            <h2 className="font-semibold">{t("clubs")}</h2>
            <p className="text-sm text-slate-600">{t("clubsText")}</p>
          </Link>
        )}
        {current?.role === "club_manager" && current.scope_id && (
          <Link href={`/clubs/${current.scope_id}`} className="card hover:border-brand">
            <h2 className="font-semibold">{t("myClub")}</h2>
            <p className="text-sm text-slate-600">{t("myClubText")}</p>
          </Link>
        )}
        <Link href="/matches" className="card hover:border-brand">
          <h2 className="font-semibold">{t("matches")}</h2>
          <p className="text-sm text-slate-600">{t("matchesText")}</p>
        </Link>
        <Link href="/exercises" className="card hover:border-brand">
          <h2 className="font-semibold">{t("exerciseBank")}</h2>
          <p className="text-sm text-slate-600">{t("exerciseBankText")}</p>
        </Link>
      </div>
    </div>
  );
}
