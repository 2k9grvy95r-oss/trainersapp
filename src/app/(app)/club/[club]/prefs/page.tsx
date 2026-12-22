import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { centsInput } from "@/lib/money";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { bookYear, byRanking, type InterclubBoard } from "@/lib/club";
import { todayBrussels } from "@/lib/volunteer";
import { saveInterclubSetting } from "../../actions";

type Pref = {
  player_id: string; wants: "yes" | "maybe" | "no"; team_wish: string | null; per_month: number | null; veterans: boolean;
  note: string | null; updated_at: string;
};

// Competitievoorkeuren and interclub settings: the interclubleider opens the wishes form for next
// season, sees who answered what, and sets the km allowance for drives.
export default async function PrefsPage({ params, searchParams }: PageProps<"/club/[club]/prefs">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/prefs`;
  const t = await getTranslations("competition");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const y = bookYear(today) + 1;
  const nextSeason = `${y}-${y + 1}`;

  const [{ data: clubRow }, { data: manage }, { data: setting }, { data: board }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.from("interclub_setting").select("km_rate_cents, prefs_open, prefs_season").eq("club_id", club).maybeSingle(),
    // Through the board: the interclubleider may not read the player table itself.
    supabase.rpc("interclub_board", { p_club: club, p_from: today, p_to: today }),
  ]);
  if (!clubRow || !manage) notFound();
  const list = [...((board as InterclubBoard | null)?.players ?? [])].sort(byRanking);
  const season = setting?.prefs_season ?? nextSeason;
  const { data: prefsData } = await supabase
    .from("interclub_preference")
    .select("player_id, wants, team_wish, per_month, veterans, note, updated_at")
    .eq("season", season)
    .in("player_id", list.map((p) => p.id));
  const prefs = new Map(((prefsData ?? []) as Pref[]).map((p) => [p.player_id, p]));
  const count = (w: string) => [...prefs.values()].filter((p) => p.wants === w).length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("prefsTitle")}</h1>
        <p className="page-sub">{clubRow.name} · {season}</p>
      </div>
      <TabBack href={`/club/${club}/interclub`} label={t("interclub")} tab={null} />
      <Flash msg={sp.msg} />

      <form action={saveInterclubSetting} className="card flex flex-col gap-2 text-sm">
        <input type="hidden" name="club_id" value={club} />
        <input type="hidden" name="back" value={path} />
        <h2 className="section-title">{t("settings")}</h2>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="prefs_open" defaultChecked={setting?.prefs_open ?? false} />
          {t("prefsOpen")}
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("prefsSeason")}</span>
          <input name="prefs_season" className="input" defaultValue={season} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("kmRate")}</span>
          <input name="km_rate" inputMode="decimal" className="input w-32" defaultValue={centsInput(setting?.km_rate_cents ?? 25)} />
        </label>
        <button className="btn-primary self-start">{t("save")}</button>
      </form>

      <section className="card flex flex-col gap-1 text-sm">
        <h2 className="section-title">{t("prefsAnswers", { answered: prefs.size, total: list.length })}</h2>
        <p className="text-xs text-slate-500">{t("prefsCounts", { yes: count("yes"), maybe: count("maybe"), no: count("no") })}</p>
        <ul>
          {list.map((p) => {
            const pr = prefs.get(p.id);
            return (
              <li key={p.id} className="border-b border-slate-100 py-1.5 last:border-0">
                <div className="flex justify-between gap-2">
                  <span>{p.name}{p.ranking ? <span className="text-slate-500"> ({p.ranking})</span> : null}</span>
                  <span className={pr ? (pr.wants === "yes" ? "text-emerald-700" : pr.wants === "no" ? "text-red-700" : "text-amber-700") : "text-slate-400"}>
                    {pr ? t(`wants_${pr.wants}`) : t("noAnswer")}
                  </span>
                </div>
                {pr && (pr.team_wish || pr.per_month != null || pr.veterans || pr.note) && (
                  <div className="text-xs text-slate-500">
                    {[pr.team_wish && t("teamWishShort", { team: pr.team_wish }), pr.per_month != null && t("perMonthShort", { n: pr.per_month }),
                      pr.veterans && t("veteransShort"), pr.note, format.dateTime(new Date(pr.updated_at), { day: "numeric", month: "short" })]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
