import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { booksUrl } from "@/lib/books";
import { getHeaderInfo, requireUser } from "@/lib/supabase/server";
import { getCurrentContext, hasTask, TRAINING_ROLES, type AppContext } from "@/lib/context";
import { Tiles, type Tile } from "@/components/tiles";
import type { MyOrg } from "@/lib/club";
import { MyTournaments } from "@/components/my-tournaments";
import { orgTiles } from "@/lib/club-tiles";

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
  const isTrainer = hasTask(ctx, TRAINING_ROLES);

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
              <span className="font-mono text-[10px] uppercase opacity-70">{format.dateTime(d, { month: "short", timeZone: "UTC" })}</span>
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

async function myOrgs(supabase: SupabaseClient) {
  const { data } = await supabase.rpc("my_orgs");
  return (data ?? []) as MyOrg[];
}

type Block = { title?: string; tiles: Tile[] };

// Tiles on the home screen per hat: the things one does often that are not in the bottom bar.
async function homeTiles(supabase: SupabaseClient, ctx: AppContext | null): Promise<Block[]> {
  const t = await getTranslations("home");
  const list = (items: (Tile | false | null)[]) => items.filter(Boolean) as Tile[];
  const clubTile: Tile = { href: "/club", title: t("tileClub"), sub: t("tileClubSub"), icon: "club", tone: "rose" };
  if (!ctx) return [{ tiles: [{ href: "/club-request", title: t("tileClubRequest"), icon: "club", tone: "slate" }] }];
  const club = ctx.scope_type === "club" ? ctx.scope_id : null;
  const p = ctx.player_id;
  if (p) {
    return [{ tiles: list([
      { href: "/agenda", title: t("tileAgenda"), sub: t("tileAgendaSub"), icon: "trainings", tone: "teal" },
      { href: "/overview", title: t("tileMyNumbers"), sub: t("tileMyNumbersSub"), icon: "chart", tone: "slate" },
      { href: `/players/${p}/stats`, title: t("tileStats"), sub: t("tileStatsSub"), icon: "trophy", tone: "amber" },
      { href: `/players/${p}/h2h`, title: t("tileH2h"), sub: t("tileH2hSub"), icon: "groups", tone: "violet" },
      { href: `/players/${p}/report`, title: t("tileReport"), icon: "print", tone: "slate" },
      clubTile,
      ctx.hat === "parent" && { href: "/privacy", title: t("tilePrivacy"), sub: t("tilePrivacySub"), icon: "shield", tone: "rose" },
    ]) }];
  }

  const manager = hasTask(ctx, ["club_manager"]);
  if (ctx.hat === "club" || ctx.hat === "board") {
    const sport = hasTask(ctx, ["provincial_manager", "technical_director", "national_technical_director"]);
    const organises = manager || sport || hasTask(ctx, ["tournament_leader", ...(ctx.hat === "board" ? ["chair", "secretary"] : [])]);
    const org = (await myOrgs(supabase)).find((o) => o.org_id === ctx.scope_id);
    const { mine, everyone } = org
      ? await orgTiles(org, { people: org.org_type === "club" ? manager : org.admin, tournaments: organises })
      : { mine: [], everyone: [] };
    const { data: approver } = hasTask(ctx, ["national_technical_director", "technical_director"])
      ? await supabase.rpc("is_club_manager_approver") : { data: false };
    return [
      {
        title: t("myTasks"),
        tiles: list([
          manager && !!club && { href: `/clubs/${club}`, title: t("tileMembers"), sub: t("tileMembersSub"), icon: "groups", tone: "violet" },
          manager && { href: "/trainings", title: t("tileTrainings"), sub: t("tileTrainingsSub"), icon: "trainings", tone: "teal" },
          sport && { href: "/regions", title: t("tileRegion"), sub: t("tileRegionSub"), icon: "map", tone: "violet" },
          hasTask(ctx, ["provincial_manager"]) && { href: "/trainings", title: t("tileTrainings"), sub: t("tileTrainingsSub"), icon: "trainings", tone: "teal" },
          !org && organises && { href: "/tournaments", title: t("tileTournaments"), sub: t("tileTournamentsSub"), icon: "trophy", tone: "amber" },
          ...mine,
          (manager || sport) && { href: "/overview", title: t("tileNumbers"), sub: t("tileNumbersSub"), icon: "chart", tone: "slate" },
          !!approver && { href: "/club-requests", title: t("tileClubRequests"), icon: "groups", tone: "amber" },
        ]),
      },
      // Someone with many tasks finds these under "Meer": the home screen stays short.
      { title: t("forMembers"), tiles: list([...(mine.length > 4 ? [] : everyone), ctx.hat === "board" && clubTile, sport && { href: "/guide", title: t("tileGuide"), sub: t("tileGuideSub"), icon: "book", tone: "teal" }]) },
    ];
  }

  return [{ tiles: list([
    hasTask(ctx, ["coach"]) && { href: "/matches/new", title: t("tileNewEvent"), sub: t("tileNewEventSub"), icon: "plus", tone: "amber" },
    hasTask(ctx, TRAINING_ROLES) && { href: "/trainings/new", title: t("tileNewTraining"), sub: t("tileNewTrainingSub"), icon: "plus", tone: "teal" },
    ctx.role !== "sparring" && { href: "/overview", title: t("tileNumbers"), sub: t("tileNumbersSub"), icon: "chart", tone: "slate" },
    !!club && { href: `/clubs/${club}/stats`, title: t("tileClubStats"), icon: "chart", tone: "blue" },
    !!club && hasTask(ctx, ["coach"]) && { href: `/matches/report?club=${club}`, title: t("tileSeason"), icon: "trophy", tone: "amber" },
    ctx.hat === "admin" && { href: "/tournaments", title: t("tileTournaments"), sub: t("tileTournamentsSub"), icon: "trophy", tone: "amber" },
    clubTile,
    { href: "/guide", title: t("tileGuide"), sub: t("tileGuideSub"), icon: "book", tone: "teal" },
  ]) }];
}

// "Te doen" with the club or board hat on: only what really waits for this person.
async function Todo({ supabase, ctx }: { supabase: SupabaseClient; ctx: AppContext }) {
  const t = await getTranslations("home");
  const id = ctx.scope_id;
  const club = ctx.scope_type === "club";
  const none = Promise.resolve({ data: null, count: 0 });
  const [{ data: claims }, { count: applications }, { data: erasures }] = await Promise.all([
    hasTask(ctx, ["club_manager", "chair", "treasurer"]) && !(await booksUrl(supabase, ctx.scope_type ?? "", id ?? "")) ? supabase.rpc("expense_claims", { p_type: ctx.scope_type, p_org: id }) : none,
    club && hasTask(ctx, ["club_manager", "chair", "secretary"])
      ? supabase.from("member_application").select("id", { count: "exact", head: true }).eq("club_id", id).eq("status", "new") : none,
    club && hasTask(ctx, ["club_manager"]) ? supabase.rpc("pending_erasures", { p_club: id }) : none,
  ]);
  const open = ((claims ?? []) as { status: string }[]).filter((c) => c.status === "submitted").length;
  const wait = ((erasures ?? []) as { confirmed_at: string | null }[]).filter((e) => !e.confirmed_at).length;
  const items = [
    open > 0 && { href: `/org/${ctx.scope_type}/${id}/finance?tab=claims`, text: t("todoClaims", { count: open }) },
    !!applications && { href: `/club/${id}/applications`, text: t("todoApplications", { count: applications }) },
    wait > 0 && { href: `/clubs/${id}?tab=erasures`, text: t("todoErasures", { count: wait }) },
  ].filter(Boolean) as { href: string; text: string }[];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="section-title">{t("todo")}</h2>
      <ul className="card flex flex-col divide-y divide-slate-100 py-1">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex items-center justify-between gap-2 py-2.5 font-semibold hover:text-brand">
              {i.text} <span aria-hidden="true">→</span>
            </Link>
          </li>
        ))}
        {!items.length && <li className="py-2.5 text-sm text-slate-600">{t("todoNone")}</li>}
      </ul>
    </section>
  );
}

// Loads next to "Vandaag" and "Te doen", so the blocks do not wait for each other.
async function HomeTiles({ supabase, ctx }: { supabase: SupabaseClient; ctx: AppContext | null }) {
  const blocks = await homeTiles(supabase, ctx);
  return blocks.filter((b) => b.tiles.length > 0).map((b, i) => (
    <section key={i} className="flex flex-col gap-2">
      {b.title && <h2 className="section-title">{b.title}</h2>}
      <Tiles items={b.tiles} />
    </section>
  ));
}

export default async function HomePage() {
  const t = await getTranslations("home");
  const { supabase, user } = await requireUser();
  const [{ contexts, current }, profile] = await Promise.all([getCurrentContext(supabase, user!.id), getHeaderInfo()]);
  const office = current?.hat === "club" || current?.hat === "board";
  // A club manager who also gives trainings but has no trainer hat keeps "Vandaag" here.
  const today = current && (!office || (hasTask(current, TRAINING_ROLES) && !contexts.some((c) => c.hat === "trainer")));

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-black tracking-tight">{t("welcome", { name: profile?.full_name ?? "" })}</h1>
      {!current && (
        <div className="card">
          <p>{t("noRoles")}</p>
        </div>
      )}
      {current && office && <Todo supabase={supabase} ctx={current} />}
      {current?.player_id && <MyTournaments supabase={supabase} />}
      {today && <Today supabase={supabase} userId={user!.id} ctx={current} />}
      <HomeTiles supabase={supabase} ctx={current} />
    </div>
  );
}
