import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { groupPlayers } from "@/lib/trainings";
import { testName, type FitnessTest } from "@/lib/fitness";
import { todayBrussels } from "@/lib/volunteer";
import { saveFitness } from "../../../together-actions";

// Physical tests of a group: choose a test and a day, fill in the results of everybody.
export default async function GroupTestsPage({ params, searchParams }: PageProps<"/groups/[id]/tests">) {
  const { id } = await params;
  const sp = await searchParams;
  const t = await getTranslations("together");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const [{ data: group }, { data: canPlan }, { data: testRows }, players] = await Promise.all([
    supabase.from("training_group").select("id, name").eq("id", id).maybeSingle(),
    supabase.rpc("can_plan_group", { p_group: id }),
    supabase.from("fitness_test").select("id, code, name_nl, name_fr, name_en, unit, lower_is_better").order("sort"),
    groupPlayers(supabase, id),
  ]);
  if (!group || !canPlan) notFound();
  const tests = (testRows ?? []) as FitnessTest[];
  const test = tests.find((x) => x.code === sp.test) ?? tests[0];
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayBrussels();
  const { data: rows } = players.length
    ? await supabase.from("fitness_result").select("player_id, tested_on, value").eq("test_id", test.id)
        .in("player_id", players.map((p) => p.id)).order("tested_on", { ascending: false })
    : { data: [] };
  const results = (rows ?? []) as { player_id: string; tested_on: string; value: number }[];
  const num = (v: number) => format.number(Number(v), { maximumFractionDigits: 2, useGrouping: false });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("tests")}</h1>
        <p className="page-sub">{group.name}</p>
      </div>
      <TabBack href={`/groups/${id}`} label={group.name} tab={null} />
      <Flash msg={sp.msg} />
      <form method="get" className="card flex flex-wrap items-end gap-2">
        <label className="flex min-w-48 flex-1 flex-col gap-1">
          <span className="label">{t("test")}</span>
          <select name="test" defaultValue={test.code} className="input">
            {tests.map((x) => <option key={x.id} value={x.code}>{testName(x, locale)}{x.unit ? ` (${x.unit})` : ""}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("day")}</span>
          <input type="date" name="date" defaultValue={date} required className="input" />
        </label>
        <button className="btn-secondary">{t("choose")}</button>
      </form>
      {players.length ? (
        <form key={`${test.id}-${date}`} action={saveFitness} className="card flex flex-col gap-2 text-sm">
          <input type="hidden" name="group_id" value={id} />
          <input type="hidden" name="test_id" value={test.id} />
          <input type="hidden" name="tested_on" value={date} />
          <input type="hidden" name="back" value={`/groups/${id}/tests?test=${test.code}&date=${date}`} />
          <h2 className="font-semibold">{testName(test, locale)}</h2>
          {players.map((p) => {
            const now = results.find((r) => r.player_id === p.id && r.tested_on === date);
            const before = results.find((r) => r.player_id === p.id && r.tested_on < date);
            return (
              <div key={p.id} className="flex items-center gap-2">
                <Link href={`/players/${p.id}?tab=tests`} className="min-w-0 flex-1">
                  {p.first_name} {p.last_name}
                  {before && (
                    <span className="block text-xs text-slate-500">
                      {t("previous", { value: `${num(before.value)} ${test.unit}`.trim(), date: format.dateTime(new Date(`${before.tested_on}T12:00:00Z`), { day: "numeric", month: "short" }) })}
                    </span>
                  )}
                </Link>
                <input name={`v_${p.id}`} inputMode="decimal" defaultValue={now ? num(now.value) : ""} className="input w-24 text-right" aria-label={`${p.first_name} ${p.last_name}`} />
                <span className="w-6 text-slate-500">{test.unit}</span>
              </div>
            );
          })}
          <button className="btn-primary self-start">{t("save")}</button>
          <p className="text-xs text-slate-500">{t("testsHelp")}</p>
        </form>
      ) : (
        <p className="card text-sm text-slate-600">{t("noPlayers")}</p>
      )}
    </div>
  );
}
