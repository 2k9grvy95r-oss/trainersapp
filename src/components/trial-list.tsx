import { getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { setTrialCame } from "@/app/(app)/club/open-actions";
import { todayBrussels } from "@/lib/volunteer";

type Trial = { id: string; name: string; birth_year: number | null; phone: string | null; wish: string | null; came: boolean | null };

// For the trainers: who comes to try this training, booked on the public sign-up page of the club.
export async function TrialList({ supabase, training }: { supabase: SupabaseClient; training: { id: string; date: string } }) {
  const { data } = await supabase.rpc("training_trials", { p_training: training.id });
  const trials = (data ?? []) as Trial[];
  if (!trials.length) return null;
  const t = await getTranslations("open");
  const year = Number(training.date.slice(0, 4));
  const now = training.date <= todayBrussels();
  return (
    <section className="card flex flex-col gap-2 border-sky-200 bg-sky-50 text-sm">
      <h2 className="font-semibold">{t("trialsTitle", { count: trials.length })}</h2>
      <ul className="flex flex-col divide-y divide-sky-100">
        {trials.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="font-medium">{x.name}</span>
              {x.birth_year && <span className="text-slate-600"> · {t("yearsOld", { age: year - x.birth_year })}</span>}
              {x.phone && <a href={`tel:${x.phone.replace(/[^\d+]/g, "")}`} className="text-brand"> · {x.phone}</a>}
              {x.wish && <span className="block text-xs text-slate-600">{x.wish}</span>}
            </span>
            {now && (
              <form action={setTrialCame} className="flex gap-1">
                <input type="hidden" name="id" value={x.id} />
                <input type="hidden" name="back" value={`/trainings/${training.id}`} />
                {([true, false] as const).map((v) => (
                  <button key={String(v)} name="came" value={v ? "1" : "0"} aria-pressed={x.came === v}
                    className={`chip ${x.came === v ? (v ? "bg-emerald-600 text-white" : "bg-red-600 text-white") : "bg-white"}`}>{t(v ? "came" : "notCame")}</button>
                ))}
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
