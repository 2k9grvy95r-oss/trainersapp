import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext, TRAINING_ROLES, type AppContext } from "@/lib/context";
import { PlayerDashboard, StaffDashboard } from "@/components/dashboard";
import { AvailabilityCard } from "@/components/availability-card";

// Club roles see the whole club on their dashboard; trainers see their own groups.
const CLUB_DASHBOARD_ROLES = ["club_manager", "head_trainer", "coach"];

type NextTraining = { id: string; date: string; start_time: string | null; group_id: string; lesson_goal: string | null; training_group: { name: string } | null };
const SELECT = "id, date, start_time, group_id, lesson_goal, training_group(name)";

// Today's date in Belgium (the server runs in UTC).
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

// "Vandaag": what a trainer or player needs to know when opening the app.
async function Today({ supabase, userId, ctx }: { supabase: SupabaseClient; userId: string; ctx: AppContext }) {
  const t = await getTranslations("home");
  const tev = await getTranslations("evaluate");
  const format = await getFormatter();
  const day = today();
  const isTrainer = TRAINING_ROLES.includes(ctx.role);

  let next: NextTraining | null = null;
  if (isTrainer) {
    const { data: groups } = await supabase.rpc("my_plannable_groups");
    const ids = ((groups ?? []) as { id: string }[]).map((g) => g.id);
    const mine = `trainer_id.eq.${userId},co_trainer_id.eq.${userId}`;
    const filter = ids.length ? `${mine},group_id.in.(${ids.join(",")})` : mine;
    const { data } = await supabase.from("training").select(SELECT).or(filter).gte("date", day).neq("status", "cancelled")
      .order("date").order("start_time").limit(1).maybeSingle();
    next = data as unknown as NextTraining | null;
  } else if (ctx.player_id) {
    const { data: members } = await supabase.from("group_member").select("group_id").eq("player_id", ctx.player_id);
    const ids = ((members ?? []) as { group_id: string }[]).map((m) => m.group_id);
    if (ids.length) {
      const { data } = await supabase.from("training").select(SELECT).in("group_id", ids).gte("date", day)
        .in("status", ["planned", "given"]).order("date").order("start_time").limit(1).maybeSingle();
      next = data as unknown as NextTraining | null;
    }
  }

  // Trainer: who is absent or injured for the next training.
  let absent: { name: string; reason: string }[] = [];
  let injured: string[] = [];
  let memberCount = 0;
  if (isTrainer && next) {
    const { data: members } = await supabase.from("group_member").select("player(id, first_name, last_name)").eq("group_id", next.group_id);
    const players = ((members ?? []) as unknown as { player: { id: string; first_name: string; last_name: string } | null }[])
      .map((m) => m.player).filter((p): p is NonNullable<typeof p> => !!p);
    const ids = players.map((p) => p.id);
    memberCount = ids.length;
    const name = (id: string) => { const p = players.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : ""; };
    if (ids.length) {
      const [{ data: abs }, { data: inj }] = await Promise.all([
        supabase.from("absence").select("player_id, reason").in("player_id", ids).lte("from_date", next.date).gte("to_date", next.date),
        supabase.from("injury").select("player_id").in("player_id", ids).eq("status", "active"),
      ]);
      absent = ((abs ?? []) as { player_id: string; reason: string }[]).map((a) => ({ name: name(a.player_id), reason: a.reason }));
      injured = [...new Set(((inj ?? []) as { player_id: string }[]).map((i) => name(i.player_id)))];
    }
  }

  // Player or parent: the latest quick score after a training.
  let lastRating: { rated_on: string; aspect: string; stars: number }[] = [];
  if (!isTrainer && ctx.player_id) {
    const { data } = await supabase.from("player_aspect_rating").select("rated_on, aspect, stars").eq("player_id", ctx.player_id)
      .order("rated_on", { ascending: false }).limit(10);
    const rows = (data ?? []) as { rated_on: string; aspect: string; stars: number }[];
    lastRating = rows.filter((r) => r.rated_on === rows[0]?.rated_on);
  }

  const d = next ? new Date(next.date) : null;
  const away = new Set([...absent.map((a) => a.name), ...injured]).size;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="section-title">
          {next && next.date !== day ? t("nextTraining") : t("today")}
          {next?.start_time ? ` · ${next.start_time.slice(0, 5)}` : ""}
        </h2>
        {next && (
          <Link href={`/trainings/${next.id}`} className="text-sm text-slate-500 hover:text-brand">
            {t("open")} →
          </Link>
        )}
      </div>
      <div className="card flex flex-col gap-3">
        {next && d ? (
          <Link href={`/trainings/${next.id}`} className="flex items-center gap-3">
            <span className={`date-tile ${next.date === day ? "bg-ink text-white" : ""}`}>
              <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(d, { weekday: "short" })}</span>
              <span className="text-xl font-black">{d.getUTCDate()}</span>
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-lg font-bold">{next.training_group?.name}</span>
              {next.lesson_goal && <span className="truncate text-sm text-slate-500">{next.lesson_goal}</span>}
            </span>
          </Link>
        ) : (
          <p className="text-sm text-slate-600">{t("noNextTraining")}</p>
        )}
        {isTrainer && next && (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-emerald-50 py-2 text-emerald-700">
                <div className="text-lg font-bold">{Math.max(0, memberCount - away)}</div>
                <div className="text-[11px]">{t("coming")}</div>
              </div>
              <div className={`rounded-xl py-2 ${absent.length ? "bg-red-50 text-red-600" : "bg-slate-50 text-slate-400"}`}>
                <div className="text-lg font-bold">{absent.length}</div>
                <div className="text-[11px]">{t("absentShort")}</div>
              </div>
              <div className={`rounded-xl py-2 ${injured.length ? "bg-amber-50 text-amber-700" : "bg-slate-50 text-slate-400"}`}>
                <div className="text-lg font-bold">{injured.length}</div>
                <div className="text-[11px]">{t("injuredShort")}</div>
              </div>
            </div>
            {(absent.length > 0 || injured.length > 0) && (
              <div className="flex flex-col gap-1 text-sm text-slate-600">
                {absent.length > 0 && (
                  <p>{t("absent")}: {absent.map((a) => `${a.name} (${tev(`reason.${a.reason}`)})`).join(", ")}</p>
                )}
                {injured.length > 0 && <p>{t("injured")}: {injured.join(", ")}</p>}
              </div>
            )}
            {next.date === day && (
              <Link href={`/trainings/${next.id}/live`} className="btn-primary py-3 text-center">
                ▶ {t("startTraining")}
              </Link>
            )}
          </>
        )}
        {lastRating.length > 0 && (
          <div className="border-t border-slate-100 pt-3 text-sm">
            <p className="label">{t("lastRating", { date: format.dateTime(new Date(lastRating[0].rated_on), { day: "numeric", month: "short" }) })}</p>
            <p className="mt-1 flex flex-wrap gap-3">
              {lastRating.map((r) => (
                <span key={r.aspect}>
                  {tev(`aspect.${r.aspect}`)} <span className="text-amber-500">{"★".repeat(r.stars)}</span>
                </span>
              ))}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

export default async function HomePage() {
  const t = await getTranslations("home");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const { data: profile } = await supabase.from("profile").select("full_name").eq("id", user!.id).single();

  const tiles: { href: string; title: string; text: string }[] = [];
  if (current && TRAINING_ROLES.includes(current.role)) tiles.push({ href: "/trainings", title: t("myTrainings"), text: t("myTrainingsText") });
  if (current?.role === "admin") tiles.push({ href: "/admin", title: t("clubs"), text: t("clubsText") });
  if (current?.role === "club_manager" && current.scope_id)
    tiles.push({ href: `/clubs/${current.scope_id}`, title: t("myClub"), text: t("myClubText") });
  tiles.push({ href: "/matches", title: t("matches"), text: t("matchesText") });
  tiles.push({ href: "/exercises", title: t("exerciseBank"), text: t("exerciseBankText") });

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-2xl font-black tracking-tight">{t("welcome", { name: profile?.full_name ?? "" })}</h1>
      {!current && (
        <div className="card">
          <p>{t("noRoles")}</p>
          <Link href="/club-request" className="mt-2 inline-block text-sm text-brand hover:underline">
            {t("clubRequest")}
          </Link>
        </div>
      )}
      {current?.player_id && <PlayerDashboard supabase={supabase} playerId={current.player_id} />}
      {current && !current.player_id && (TRAINING_ROLES.includes(current.role) || current.role === "coach") && (
        <StaffDashboard
          supabase={supabase}
          clubId={current.scope_type === "club" && CLUB_DASHBOARD_ROLES.includes(current.role) ? current.scope_id : null}
          title={current.scope_name}
        />
      )}
      {current && <Today supabase={supabase} userId={user!.id} ctx={current} />}
      {current?.player_id && <AvailabilityCard supabase={supabase} playerId={current.player_id} />}
      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("shortcuts")}</h2>
        <div className="grid grid-cols-2 gap-3">
          {tiles.map((x) => (
            <Link key={x.href} href={x.href} className="card flex flex-col gap-1">
              <span className="font-bold">{x.title}</span>
              <span className="text-xs text-slate-500">{x.text}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
