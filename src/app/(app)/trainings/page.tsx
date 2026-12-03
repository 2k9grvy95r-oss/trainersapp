import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";

type Row = {
  id: string;
  date: string;
  start_time: string | null;
  status: string;
  duration_min: number | null;
  lesson_goal: string | null;
  training_group: { name: string } | null;
};

// Trainings of the groups this user may plan for, plus the ones they give.
export default async function TrainingsPage({ searchParams }: PageProps<"/trainings">) {
  const { msg } = await searchParams;
  const t = await getTranslations("trainings");
  const ts = await getTranslations("trainingEnums.status");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: groups } = await supabase.rpc("my_plannable_groups");
  const groupIds = ((groups ?? []) as { id: string }[]).map((g) => g.id);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  now.setUTCDate(now.getUTCDate() - 14);
  const from = now.toISOString().slice(0, 10);
  const filter = groupIds.length ? `trainer_id.eq.${user!.id},group_id.in.(${groupIds.join(",")})` : `trainer_id.eq.${user!.id}`;
  const { data } = await supabase
    .from("training")
    .select("id, date, start_time, status, duration_min, lesson_goal, training_group(name)")
    .or(filter)
    .gte("date", from)
    .order("date")
    .order("start_time")
    .limit(100);
  const rows = (data ?? []) as unknown as Row[];
  const upcoming = rows.filter((r) => r.date >= today);
  const past = rows.filter((r) => r.date < today).reverse();

  const list = (items: Row[]) => (
    <ul className="flex flex-col gap-2">
      {items.map((r) => (
        <li key={r.id}>
          <Link href={`/trainings/${r.id}`} className="card flex flex-col gap-1 hover:border-brand">
            <div className="flex justify-between gap-2">
              <span className="font-semibold">
                {format.dateTime(new Date(r.date), { weekday: "short", day: "numeric", month: "short" })}
                {r.start_time ? ` · ${r.start_time.slice(0, 5)}` : ""}
              </span>
              <span className="text-sm text-slate-500">{ts(r.status)}</span>
            </div>
            <div className="text-sm text-slate-600">
              {[r.training_group?.name, r.duration_min ? `${r.duration_min} min` : null, r.lesson_goal].filter(Boolean).join(" · ")}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        {groupIds.length > 0 && (
          <Link href="/trainings/new" className="btn-primary">
            {t("new")}
          </Link>
        )}
      </div>
      <Flash msg={msg} />
      {!groupIds.length && <p className="card text-sm text-slate-600">{t("noGroups")}</p>}
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t("upcoming")}</h2>
        {upcoming.length ? list(upcoming) : <p className="card text-slate-600">{t("empty")}</p>}
      </section>
      {past.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("past")}</h2>
          {list(past)}
        </section>
      )}
    </div>
  );
}
