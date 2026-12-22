import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext } from "@/lib/context";
import { TabBack } from "@/components/tiles";
import { RuleLink } from "@/components/rule-link";
import { HandicapCalculator } from "./calculator";

// Cup match with handicap: how many points does who get at the start of every set?
export default async function HandicapPage() {
  const t = await getTranslations("interclub");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user.id);
  // Names to pick from: the players of the own club. Any other player: choose the ranking.
  const { data } = current?.scope_type === "club"
    ? await supabase.from("player").select("id, first_name, last_name, ranking").eq("club_id", current.scope_id).eq("active", true).is("deleted_at", null).not("ranking", "is", null).order("last_name").order("first_name").limit(500)
    : { data: null };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("handicapTitle")}</h1>
        <p className="page-sub">{t("handicapSub")}</p>
      </div>
      <TabBack href="/matches" label={t("handicapBack")} tab={null} />
      <HandicapCalculator players={(data ?? []).map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, ranking: p.ranking as string }))} />
      <ul className="card list-disc pl-8 text-sm text-slate-700">
        <li>{t("handicapRule1")}</li>
        <li>{t("handicapRule2")}</li>
        <li>{t("handicapRule3")}</li>
        <li>{t("handicapRule4")}</li>
      </ul>
      <p className="text-xs text-slate-500"><RuleLink rule="handicap" label={t("handicapSource")} /> · <RuleLink rule="cupSquad" label={t("handicapCup")} /></p>
    </div>
  );
}
