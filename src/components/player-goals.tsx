import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addGoal, deleteGoal, updateGoal } from "@/app/(app)/players/goal-actions";
import { brusselsToday } from "@/lib/live";

type Goal = {
  id: string;
  title: string;
  note: string | null;
  target_date: string | null;
  status: "open" | "achieved" | "dropped";
  progress: number | null;
  closed_at: string | null;
  player_goal_exercise: { exercise: { id: string; number: number | null; variant: string | null; title: string | null } | null }[];
};

// Personal goals: 2 or 3 work points with a target date, linked to exercises.
// Staff add and update them; the player and the parents read along.
export async function PlayerGoals({ supabase, playerId, staff }: { supabase: SupabaseClient; playerId: string; staff: boolean }) {
  const t = await getTranslations("goals");
  const format = await getFormatter();
  const { data } = await supabase
    .from("player_goal")
    .select("id, title, note, target_date, status, progress, closed_at, player_goal_exercise(exercise(id, number, variant, title))")
    .eq("player_id", playerId)
    .order("status")
    .order("target_date", { nullsFirst: false });
  const goals = (data ?? []) as unknown as Goal[];
  const open = goals.filter((g) => g.status === "open");
  const closed = goals.filter((g) => g.status !== "open");
  if (!goals.length && !staff) {
    return (
      <section id="goals" className="card flex flex-col gap-1">
        <h2 className="font-semibold">{t("title")}</h2>
        <p className="text-sm text-slate-600">{t("noneYet")}</p>
      </section>
    );
  }
  const today = brusselsToday();
  const hidden = (g: Goal) => (
    <>
      <input type="hidden" name="player_id" value={playerId} />
      <input type="hidden" name="goal_id" value={g.id} />
    </>
  );

  const card = (g: Goal) => (
    <li key={g.id} className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold">
          {g.status === "achieved" ? "✅ " : g.status === "dropped" ? "✖ " : "🎯 "}
          {g.title}
        </span>
        {g.target_date && (
          <span className={`shrink-0 text-xs ${g.status === "open" && g.target_date < today ? "font-semibold text-red-600" : "text-slate-500"}`}>
            {t("until", { date: format.dateTime(new Date(g.target_date), { dateStyle: "medium" }) })}
          </span>
        )}
      </div>
      {g.note && <p className="text-sm text-slate-600">{g.note}</p>}
      {g.progress != null && !(staff && g.status === "open") && (
        <p className="text-sm">
          {t("progress")}: <span className="text-amber-500">{"★".repeat(g.progress)}</span>
          <span className="text-slate-300">{"★".repeat(5 - g.progress)}</span>
        </p>
      )}
      {g.player_goal_exercise.length > 0 && (
        <p className="flex flex-wrap gap-1.5 text-xs">
          {g.player_goal_exercise
            .map((x) => x.exercise)
            .filter((e): e is NonNullable<typeof e> => !!e)
            .map((e) => (
              <Link key={e.id} href={`/exercises/${e.id}`} className="rounded-full bg-slate-100 px-2 py-0.5 hover:bg-slate-200">
                {e.number}
                {e.variant ?? ""} {e.title}
              </Link>
            ))}
        </p>
      )}
      {staff && g.status === "open" && (
        <div className="flex flex-wrap items-center gap-2">
          <form action={updateGoal} className="flex items-center gap-1">
            {hidden(g)}
            <span className="text-xs text-slate-500">{t("progress")}:</span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                name="progress"
                value={n}
                aria-label={t("stars", { n })}
                className={`h-8 w-8 rounded-lg text-lg ${g.progress != null && n <= g.progress ? "text-amber-500" : "text-slate-300"}`}
              >
                ★
              </button>
            ))}
          </form>
          <form action={updateGoal}>
            {hidden(g)}
            <button name="status" value="achieved" className="btn-secondary text-xs">
              {t("markAchieved")}
            </button>
          </form>
          <form action={updateGoal}>
            {hidden(g)}
            <button name="status" value="dropped" className="text-xs text-slate-500 hover:underline">
              {t("markDropped")}
            </button>
          </form>
        </div>
      )}
      {staff && g.status !== "open" && (
        <div className="flex gap-3 text-xs">
          <form action={updateGoal}>
            {hidden(g)}
            <button name="status" value="open" className="text-brand hover:underline">
              {t("reopen")}
            </button>
          </form>
          <form action={deleteGoal} data-confirm>
            {hidden(g)}
            <button className="text-red-600 hover:underline">{t("delete")}</button>
          </form>
        </div>
      )}
    </li>
  );

  return (
    <section id="goals" className="card flex flex-col gap-3">
      <h2 className="font-semibold">{t("title")}</h2>
      {!open.length && <p className="text-sm text-slate-600">{t("none")}</p>}
      <ul className="flex flex-col gap-2">{open.map(card)}</ul>
      {closed.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-brand">{t("closed", { n: closed.length })}</summary>
          <ul className="mt-2 flex flex-col gap-2">{closed.map(card)}</ul>
        </details>
      )}
      {staff && (
        <details className="rounded-xl bg-slate-50 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-brand">+ {t("add")}</summary>
          <form action={addGoal} className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="player_id" value={playerId} />
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("goalTitle")}
              <input name="title" required maxLength={120} placeholder={t("titlePlaceholder")} className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("targetDate")}
              <input name="target_date" type="date" className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("exercises")}
              <input name="exercises" placeholder={t("exercisesPlaceholder")} className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("note")}
              <textarea name="note" rows={2} maxLength={1000} className="input" />
            </label>
            <button className="btn-primary">{t("save")}</button>
          </form>
        </details>
      )}
    </section>
  );
}
