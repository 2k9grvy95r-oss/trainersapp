import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext, TRAINING_ROLES } from "@/lib/context";
import { PlayerDashboard, StaffDashboard } from "@/components/dashboard";
import { TabBack } from "@/components/tiles";

// Club roles see the whole club on their dashboard; trainers see their own groups.
const CLUB_DASHBOARD_ROLES = ["club_manager", "head_trainer", "coach"];

// "Cijfers": the dashboard that used to sit on the home screen, for the chosen profile.
export default async function OverviewPage() {
  const t = await getTranslations("home");
  const tn = await getTranslations("nav");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const staff = current && !current.player_id && (TRAINING_ROLES.includes(current.role) || current.role === "coach");
  return (
    <div className="flex flex-col gap-4">
      <TabBack href="/" label={tn("home")} />
      <h1 className="page-title">{current?.player_id ? t("tileMyNumbers") : t("tileNumbers")}</h1>
      {current?.player_id && <PlayerDashboard supabase={supabase} playerId={current.player_id} />}
      {staff && (
        <StaffDashboard
          supabase={supabase}
          clubId={current.scope_type === "club" && CLUB_DASHBOARD_ROLES.includes(current.role) ? current.scope_id : null}
          title={current.scope_name}
        />
      )}
      {!current?.player_id && !staff && <p className="text-sm text-slate-600">{t("noNumbers")}</p>}
    </div>
  );
}
