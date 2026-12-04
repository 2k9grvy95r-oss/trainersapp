import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext, TRAINING_ROLES, type AppContext } from "@/lib/context";
import { PlayerDashboard, StaffDashboard } from "@/components/dashboard";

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
    const filter = ids.length ? `trainer_id.eq.${userId},group_id.in.(${ids.join(",")})` : `trainer_id.eq.${userId}`;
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
  if (isTrainer && next) {
    const { data: members } = await supabase.from("group_member").select("player(id, first_name, last_name)").eq("group_id", next.group_id);
    const players = ((members ?? []) as unknown as { player: { id: string; first_name: string; last_name: string } | null }[])
      .map((m) => m.player).filter((p): p is NonNullable<typeof p> => !!p);
    const ids = players.map((p) => p.id);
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

  const [{ data: unreadNotes }, { data: channels }] = await Promise.all([
    supabase.rpc("unread_notifications"),
    supabase.rpc("my_channels"),
  ]);
  const unreadChat = ((channels ?? []) as { unread: number | null }[]).reduce((s, c) => s + Number(c.unread ?? 0), 0);
  const notes = Number(unreadNotes ?? 0);

  return (
    <section className="card flex flex-col gap-3 border-brand/30">
      <h2 className="text-lg font-semibold">{t("today")}</h2>
      {next ? (
        <Link href={`/trainings/${next.id}`} className="flex flex-col rounded-lg bg-slate-50 p-3 hover:bg-slate-100">
          <span className="text-xs uppercase text-slate-500">{next.date === day ? t("trainingToday") : t("nextTraining")}</span>
          <span className="font-semibold">
            {next.training_group?.name} · {format.dateTime(new Date(next.date), { weekday: "long", day: "numeric", month: "long" })}
            {next.start_time ? ` · ${next.start_time.slice(0, 5)}` : ""}
          </span>
          {next.lesson_goal && <span className="text-sm text-slate-600">{next.lesson_goal}</span>}
        </Link>
      ) : (
        <p className="text-sm text-slate-600">{t("noNextTraining")}</p>
      )}
      {isTrainer && next && (
        <div className="flex flex-col gap-1 text-sm">
          {absent.length === 0 && injured.length === 0 ? (
            <p className="text-slate-600">✓ {t("nobodyAbsent")}</p>
          ) : (
            <>
              {absent.length > 0 && (
                <p>🚫 {t("absent")}: {absent.map((a) => `${a.name} (${tev(`reason.${a.reason}`)})`).join(", ")}</p>
              )}
              {injured.length > 0 && <p>🩹 {t("injured")}: {injured.join(", ")}</p>}
            </>
          )}
        </div>
      )}
      {lastRating.length > 0 && (
        <div className="text-sm">
          <p className="text-slate-600">{t("lastRating", { date: format.dateTime(new Date(lastRating[0].rated_on), { day: "numeric", month: "short" }) })}</p>
          <p className="flex flex-wrap gap-3">
            {lastRating.map((r) => (
              <span key={r.aspect}>
                {tev(`aspect.${r.aspect}`)} <span className="text-amber-500">{"★".repeat(r.stars)}</span>
              </span>
            ))}
          </p>
        </div>
      )}
      {(unreadChat > 0 || notes > 0) && (
        <div className="flex flex-wrap gap-2 text-sm">
          {unreadChat > 0 && (
            <Link href="/chat" className="rounded-full bg-brand px-3 py-1 font-medium text-white">
              💬 {t("unreadChat", { count: unreadChat })}
            </Link>
          )}
          {notes > 0 && (
            <Link href="/notifications" className="rounded-full bg-amber-100 px-3 py-1 font-medium text-amber-900">
              🔔 {t("unreadNotes", { count: notes })}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

export default async function HomePage() {
  const t = await getTranslations("home");
  const tr = await getTranslations("roles");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const { data: profile } = await supabase.from("profile").select("full_name").eq("id", user!.id).single();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("welcome", { name: profile?.full_name ?? "" })}</h1>
      {current ? (
        <p className="text-slate-600">
          {t("actingAs", { role: tr(current.role), scope: current.scope_name })}
        </p>
      ) : (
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
      <div className="grid gap-3 sm:grid-cols-2">
        {current && TRAINING_ROLES.includes(current.role) && (
          <Link href="/trainings" className="card hover:border-brand">
            <h2 className="font-semibold">{t("myTrainings")}</h2>
            <p className="text-sm text-slate-600">{t("myTrainingsText")}</p>
          </Link>
        )}
        {current?.role === "admin" && (
          <Link href="/admin" className="card hover:border-brand">
            <h2 className="font-semibold">{t("clubs")}</h2>
            <p className="text-sm text-slate-600">{t("clubsText")}</p>
          </Link>
        )}
        {current?.role === "club_manager" && current.scope_id && (
          <Link href={`/clubs/${current.scope_id}`} className="card hover:border-brand">
            <h2 className="font-semibold">{t("myClub")}</h2>
            <p className="text-sm text-slate-600">{t("myClubText")}</p>
          </Link>
        )}
        <Link href="/matches" className="card hover:border-brand">
          <h2 className="font-semibold">{t("matches")}</h2>
          <p className="text-sm text-slate-600">{t("matchesText")}</p>
        </Link>
        <Link href="/exercises" className="card hover:border-brand">
          <h2 className="font-semibold">{t("exerciseBank")}</h2>
          <p className="text-sm text-slate-600">{t("exerciseBankText")}</p>
        </Link>
      </div>
    </div>
  );
}
