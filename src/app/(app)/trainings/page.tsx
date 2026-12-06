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
  group_id: string;
  training_group: { name: string } | null;
};

// Today's date in Belgium (the server runs in UTC).
function belgianToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

// Trainings of the groups this user may plan for, plus the ones they give.
export default async function TrainingsPage({ searchParams }: PageProps<"/trainings">) {
  const { msg, group } = await searchParams;
  const groupFilter = typeof group === "string" ? group : null;
  const t = await getTranslations("trainings");
  const ts = await getTranslations("trainingEnums.status");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: groupsData } = await supabase.rpc("my_plannable_groups");
  const groups = (groupsData ?? []) as { id: string; name: string }[];
  const groupIds = groups.map((g) => g.id);
  const today = belgianToday();
  const back = (days: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  };
  const twoWeeks = back(14);
  const from = back(30);
  const mine = `trainer_id.eq.${user!.id},co_trainer_id.eq.${user!.id}`;
  const filter = groupIds.length ? `${mine},group_id.in.(${groupIds.join(",")})` : mine;
  const { data } = await supabase
    .from("training")
    .select("id, date, start_time, status, duration_min, lesson_goal, group_id, training_group(name)")
    .or(filter)
    .gte("date", from)
    .order("date")
    .order("start_time")
    .limit(200);
  const all = (data ?? []) as unknown as Row[];
  const count = (s: string) => all.filter((r) => r.status === s && r.date < today).length;
  const planned = all.filter((r) => r.date >= today && (r.status === "planned" || r.status === "draft")).length;
  const rows = all.filter((r) => !groupFilter || r.group_id === groupFilter);
  const upcoming = rows.filter((r) => r.date >= today);
  const past = rows.filter((r) => r.date < today && r.date >= twoWeeks).reverse();

  // Attendance of the trainings given lately, for the bars and the list.
  const given = all.filter((r) => r.status === "given" && r.date <= today).slice(-10);
  const att = new Map<string, { n: number; total: number }>();
  if (given.length) {
    const { data: a } = await supabase.from("attendance").select("training_id, status").in("training_id", given.map((r) => r.id));
    for (const x of (a ?? []) as { training_id: string; status: string }[]) {
      const v = att.get(x.training_id) ?? { n: 0, total: 0 };
      v.total++;
      if (x.status === "present" || x.status === "late") v.n++;
      att.set(x.training_id, v);
    }
  }
  const bars = given.map((r) => {
    const v = att.get(r.id);
    return { id: r.id, pct: v && v.total ? Math.round((100 * v.n) / v.total) : null };
  });

  const list = (items: Row[]) => (
    <ul className="flex flex-col gap-2">
      {items.map((r) => {
        const day = new Date(`${r.date}T12:00:00Z`);
        const isToday = r.date === today;
        const a = att.get(r.id);
        return (
          <li key={r.id}>
            <Link href={`/trainings/${r.id}`} className="card flex items-center gap-3">
              <span className={`date-tile ${isToday ? "bg-brand text-white" : ""} ${r.status === "cancelled" ? "opacity-50" : ""}`}>
                <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(day, { weekday: "short" })}</span>
                <span className="text-xl font-black">{day.getUTCDate()}</span>
                <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(day, { month: "short", timeZone: "UTC" })}</span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`font-bold ${r.status === "cancelled" ? "text-slate-400 line-through" : ""}`}>
                  {r.training_group?.name}
                  {r.start_time ? ` · ${r.start_time.slice(0, 5)}` : ""}
                </span>
                <span className="truncate text-sm text-slate-500">
                  {[
                    r.duration_min ? `${r.duration_min} min` : null,
                    a && a.total ? t("present", { n: a.n, total: a.total }) : null,
                    r.lesson_goal,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {isToday ? (
                <span className="chip bg-teal-50 text-brand ring-0">{t("today")}</span>
              ) : r.date < today && (r.status === "draft" || r.status === "planned") ? (
                <span className="text-xs font-semibold text-amber-600">{t("toClose")}</span>
              ) : (
                <span className={`text-xs font-semibold ${r.status === "given" ? "text-emerald-600" : r.status === "cancelled" ? "text-red-500" : "text-slate-400"}`}>
                  {ts(r.status)}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t("title")}</h1>
        {groupIds.length > 0 && (
          <Link href="/trainings/new" className="btn-primary" aria-label={t("new")}>
            + {t("new")}
          </Link>
        )}
      </div>
      <Flash msg={msg} />
      {!groupIds.length && <p className="card text-sm text-slate-600">{t("noGroups")}</p>}

      {groupIds.length > 0 && (
        <section className="hero">
          <div className="label">{t("thisMonth")}</div>
          <div className="mt-2 grid grid-cols-3 text-center">
            <div>
              <div className="text-4xl font-extrabold text-emerald-400">{count("given")}</div>
              <div className="label">{t("given")}</div>
            </div>
            <div>
              <div className="text-4xl font-extrabold">{planned}</div>
              <div className="label">{t("planned")}</div>
            </div>
            <div>
              <div className={`text-4xl font-extrabold ${count("cancelled") ? "text-red-400" : "text-slate-500"}`}>{count("cancelled")}</div>
              <div className="label">{t("cancelled")}</div>
            </div>
          </div>
          {bars.length > 1 && (
            <>
              <div className="mt-4 flex h-10 items-end gap-1" aria-hidden="true">
                {bars.map((b) => (
                  <span
                    key={b.id}
                    className={`flex-1 rounded-sm ${b.pct == null ? "bg-slate-700" : b.pct >= 75 ? "bg-emerald-500" : b.pct >= 50 ? "bg-amber-400" : "bg-red-400"}`}
                    style={{ height: `${Math.max(12, b.pct ?? 40)}%` }}
                  />
                ))}
              </div>
              <div className="mt-1 text-xs text-slate-400">{t("attendancePerTraining")}</div>
            </>
          )}
        </section>
      )}

      {groups.length > 1 && (
        <nav className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <Link href="/trainings" className={`chip ${!groupFilter ? "chip-on" : ""}`}>
            {t("all")}
          </Link>
          {groups.map((g) => (
            <Link key={g.id} href={`/trainings?group=${g.id}`} className={`chip ${groupFilter === g.id ? "chip-on" : ""}`}>
              {g.name}
            </Link>
          ))}
        </nav>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("upcoming")}</h2>
        {upcoming.length ? list(upcoming) : <p className="card text-slate-600">{t("empty")}</p>}
      </section>
      {past.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("past")}</h2>
          {list(past)}
        </section>
      )}
    </div>
  );
}
