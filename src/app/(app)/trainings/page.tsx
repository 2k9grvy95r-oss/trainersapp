import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

// "Mijn trainingen": trainings this user gives. Preparing and giving trainings comes in the next step.
export default async function TrainingsPage() {
  const t = await getTranslations("trainings");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const today = new Date().toISOString().slice(0, 10);
  const { data: trainings } = await supabase
    .from("training")
    .select("id, date, start_time, status, training_group(name)")
    .eq("trainer_id", user!.id)
    .gte("date", today)
    .order("date")
    .limit(20);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {!trainings?.length ? (
        <p className="card text-slate-600">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {trainings.map((tr) => {
            const group = tr.training_group as unknown as { name: string } | null;
            return (
              <li key={tr.id} className="card flex justify-between">
                <span>
                  {format.dateTime(new Date(tr.date), { weekday: "short", day: "numeric", month: "short" })}
                  {tr.start_time ? ` · ${tr.start_time.slice(0, 5)}` : ""}
                </span>
                <span className="text-slate-600">{group?.name}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
