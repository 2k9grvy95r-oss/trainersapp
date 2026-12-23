import { bookYear, rankingStrength } from "@/lib/club";
import { ageCategory } from "@/lib/member-status";
import { todayBrussels } from "@/lib/volunteer";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { ClosedDays } from "@/components/closed-days";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import {
  addGroupMember,
  addGroupTrainer,
  deleteGroup,
  removeGroupMember,
  removeGroupTrainer,
  renameGroup,
} from "../../clubs/actions";
import { openGroupChat } from "../../chat/actions";
import { decideJoinRequest, resetInviteLink } from "../invite-actions";
import QRCode from "qrcode";
import { setTrialSpots } from "../../club/open-actions";
import { siteUrl } from "@/lib/site";
import { seasonStart } from "@/lib/period";
import { Delta, Sparkline } from "@/components/dashboard";

type GroupReport = {
  attendance: { now: number | null; before: number | null };
  trainings: { date: string; status: string; avg: number | null }[];
  players: { id: string; pct: number | null; avg: number | null }[];
};

const AVATAR = ["bg-teal-100 text-teal-800", "bg-sky-100 text-sky-800", "bg-rose-100 text-rose-800", "bg-violet-100 text-violet-800", "bg-amber-100 text-amber-800"];

const GROUP_KINDS = ["youth", "development", "competition", "recreational", "other"] as const;

type Member = {
  player: {
    id: string;
    first_name: string;
    last_name: string;
    ranking: string | null;
    birth_date: string | null;
    club: { name: string } | null;
  } | null;
};
type Found = { id: string; first_name: string; last_name: string; ranking: string | null; birth_year: number | null; club_name: string };
type Trainer = { user_id: string; profile: { full_name: string | null } | null };
type Staff = { user_id: string; role: string; profile: { full_name: string | null } | null };

export default async function GroupPage({ params, searchParams }: PageProps<"/groups/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const msg = sp.msg;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const tab = await pickTab(sp, `/groups/${id}`, ["players", "trainers", "invite", "requests", "settings", "closed"]);
  const t = await getTranslations("group");
  const ttg = await getTranslations("together");
  const tk = await getTranslations("groupKind");
  const ts = await getTranslations("memberStatus");
  const to = await getTranslations("open");
  const ageOf = (birth: string | null) => { const c = ageCategory(birth, bookYear(todayBrussels())); return c && ts(`age_${c}`); };
  const tr = await getTranslations("roles");
  const { supabase } = await requireUser();

  const { data: group } = await supabase
    .from("training_group")
    .select("id, name, kind, club_id, province_id, wing_id, trial_spots, club(name), province(name), wing(name), season(name)")
    .eq("id", id)
    .maybeSingle();
  if (!group) notFound();

  const [{ data: canManage }, { data: canPlan }, { data: members }, { data: trainers }] = await Promise.all([
    supabase.rpc("can_manage_group", { p_group: id }),
    supabase.rpc("can_plan_group", { p_group: id }),
    supabase
      .from("group_member")
      .select("player(id, first_name, last_name, ranking, birth_date, club(name))")
      .eq("group_id", id),
    supabase.from("group_trainer").select("user_id, profile(full_name:display_name)").eq("group_id", id),
  ]);

  const memberList = ((members ?? []) as unknown as Member[])
    .map((m) => m.player)
    .filter((p): p is NonNullable<Member["player"]> => !!p)
    .sort((a, b) => rankingStrength(a.ranking) - rankingStrength(b.ranking) || a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  const trainerList = (trainers ?? []) as unknown as Trainer[];

  // Choices for the add forms: active club players not yet in the group, club staff who train.
  let playerChoices: { id: string; first_name: string; last_name: string; ranking: string | null; birth_date: string | null; member_number: string | null }[] = [];
  let trainerChoices: Staff[] = [];
  let found: Found[] = [];
  const regional = !group.club_id;
  const trainerIds = new Set(trainerList.map((tt) => tt.user_id));
  const uniqueStaff = (staff: Staff[]) => {
    const seen = new Set<string>();
    return staff.filter((s) => {
      if (trainerIds.has(s.user_id) || seen.has(s.user_id)) return false;
      seen.add(s.user_id);
      return true;
    });
  };
  if (canManage && regional) {
    // Province or wing group: players from every club in the province or wing, found by name.
    let staffQuery = supabase.from("role_assignment").select("user_id, role, profile(full_name:display_name)");
    if (group.province_id) {
      staffQuery = staffQuery.eq("province_id", group.province_id).in("role", ["provincial_trainer", "provincial_manager"]);
    } else {
      const { data: provinces } = await supabase.from("province").select("id").eq("wing_id", group.wing_id!);
      const ids = (provinces ?? []).map((p) => p.id);
      staffQuery = staffQuery.or(
        `and(wing_id.eq.${group.wing_id},role.eq.technical_director),and(province_id.in.(${ids.join(",")}),role.in.(provincial_trainer,provincial_manager))`,
      );
    }
    const [{ data: staff }, search] = await Promise.all([
      staffQuery,
      q ? supabase.rpc("search_players_for_group", { p_group: id, p_query: q }) : Promise.resolve({ data: [] }),
    ]);
    trainerChoices = uniqueStaff((staff ?? []) as unknown as Staff[]);
    found = (search.data ?? []) as Found[];
  }
  if (canManage && group.club_id) {
    const [{ data: clubPlayers }, { data: staff }] = await Promise.all([
      supabase
        .from("player")
        .select("id, first_name, last_name, ranking, birth_date, member_number")
        .eq("club_id", group.club_id)
        .eq("active", true)
        .order("last_name"),
      supabase
        .from("role_assignment")
        .select("user_id, role, profile(full_name:display_name)")
        .eq("club_id", group.club_id)
        .in("role", ["head_trainer", "trainer", "club_manager"]),
    ]);
    const inGroup = new Set(memberList.map((p) => p.id));
    playerChoices = (clubPlayers ?? []).filter((p) => !inGroup.has(p.id));
    trainerChoices = uniqueStaff((staff ?? []) as unknown as Staff[]);
  }

  // Invitation link + QR code, and the requests that wait for approval.
  let invite: { url: string; qr: string; share: string } | null = null;
  let requests: { id: string; relation: string; created_at: string; player: { first_name: string; last_name: string } | null; requester_name: string | null; requester_email: string | null }[] = [];
  if (canPlan) {
    const [{ data: token }, { data: reqs }] = await Promise.all([
      supabase.rpc("group_invite_token", { p_group: id }),
      supabase.from("join_request").select("id, relation, created_at, requester_name, requester_email, player(first_name, last_name)")
        .eq("group_id", id).eq("status", "pending").order("created_at"),
    ]);
    if (token) {
      const url = `${await siteUrl()}/join/${token}`;
      invite = {
        url,
        qr: await QRCode.toString(url, { type: "svg", margin: 1, width: 200 }),
        share: `https://wa.me/?text=${encodeURIComponent(`${t("shareText", { group: group.name })} ${url}`)}`,
      };
    }
    requests = (reqs ?? []) as unknown as typeof requests;
  }

  // Key numbers for the dark card: season so far, from the group report.
  let report: GroupReport | null = null;
  if (canPlan) {
    const today = new Date();
    const { data } = await supabase.rpc("group_report", {
      p_group: id,
      p_from: seasonStart(today).toISOString().slice(0, 10),
      p_to: today.toISOString().slice(0, 10),
    });
    report = (data as GroupReport | null) ?? null;
  }
  const perPlayer = new Map((report?.players ?? []).map((p) => [p.id, p]));
  const starLine = (report?.trainings ?? [])
    .filter((x) => x.avg != null)
    .slice(0, 12)
    .reverse()
    .map((x) => Number(x.avg));
  // Average stars = the scores per exercise in the trainings, the same figure as the club
  // statistics and the club report (match and quick scores are not mixed in).
  const ratedTrainings = (report?.trainings ?? []).filter((x) => x.avg != null);
  const groupAvg = ratedTrainings.length ? ratedTrainings.reduce((sum, x) => sum + Number(x.avg), 0) / ratedTrainings.length : null;

  const owner = (group.club ?? group.province ?? group.wing) as unknown as { name: string } | null;
  const season = group.season as unknown as { name: string } | null;
  const hidden = <input type="hidden" name="group_id" value={id} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        {group.club_id ? (
          <Link href={`/clubs/${group.club_id}`} className="text-sm text-brand hover:underline">
            ← {owner?.name}
          </Link>
        ) : (
          <Link
            href={group.province_id ? `/regions/province/${group.province_id}` : `/regions/wing/${group.wing_id}`}
            className="text-sm text-brand hover:underline"
          >
            ← {owner?.name}
          </Link>
        )}
        <h1 className="page-title">{group.name}</h1>
        <p className="page-sub">
          {tk(group.kind)} · {season?.name}
        </p>
      </div>
      {tab && <TabBack href={`/groups/${id}`} label={t("overview")} tab={tab} />}
      <Flash msg={msg} />

      {!tab && report && (
        <section className="hero">
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1 border-r border-slate-700 pr-4">
              <span className="label">{t("attendanceSeason")}</span>
              <span className="flex items-baseline gap-1">
                <span className="text-5xl font-extrabold tracking-tight">{report.attendance.now == null ? "–" : `${report.attendance.now}%`}</span>
                <Delta now={report.attendance.now} before={report.attendance.before} unit="%" />
              </span>
              <span className="text-xs text-slate-400">{report.attendance.before == null ? t("noComparisonSeason") : t("vsPrevSeason")}</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="label">{t("avgStars")}</span>
              <span className="flex items-baseline gap-1">
                <span className="text-4xl font-bold">{groupAvg == null ? "–" : groupAvg.toFixed(1)}</span>
                <span className="text-amber-400">★</span>
              </span>
              <Sparkline values={starLine} min={1} max={5} />
              <span className="text-xs text-slate-400">{t("lastTrainings")}</span>
            </div>
          </div>
        </section>
      )}

      {!tab && (
        <Tiles
          items={[
            { href: `/groups/${id}?tab=players`, title: t("playersTile"), sub: t("playerCount", { count: memberList.length }), icon: "groups", tone: "violet" },
            canPlan && { href: `/trainings?group=${id}`, title: t("trainingsTile"), icon: "trainings", tone: "teal" },
            { href: `/groups/${id}?tab=trainers`, title: t("trainers"), sub: trainerList.map((x) => (x.profile?.full_name ?? "").split(" ")[0]).join(", ") || null, icon: "user", tone: "blue" },
            invite && { href: `/groups/${id}?tab=invite`, title: t("invite"), sub: t("inviteSub"), icon: "qr", tone: "slate" },
            canPlan && requests.length > 0 && { href: `/groups/${id}?tab=requests`, title: t("requestsTile"), sub: t("pendingShort", { count: requests.length }), icon: "groups", tone: "amber", badge: requests.length },
            { title: t("chat"), icon: "chat", tone: "blue", form: { action: openGroupChat, fields: { group_id: id } } },
            canPlan && { href: `/groups/${id}/tests`, title: ttg("tests"), sub: ttg("testsSub"), icon: "target", tone: "rose" },
            canPlan && { href: `/groups/${id}/report`, title: t("report"), icon: "chart", tone: "slate" },
            { href: `/groups/${id}?tab=closed`, title: t("closedDays"), icon: "trainings", tone: "amber" },
            canManage && { href: `/groups/${id}?tab=settings`, title: t("settings"), icon: "gear", tone: "slate" },
          ]}
        />
      )}

      {tab === "closed" && <ClosedDays scope="group" scopeId={id} back={`/groups/${id}?tab=closed`} canEdit={!!canPlan} />}

      {tab === "trainers" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("trainers")}</h2>
        {trainerList.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {trainerList.map((tt) => (
              <li key={tt.user_id} className="flex items-center justify-between gap-2 py-2">
                <span>{tt.profile?.full_name}</span>
                {canManage && (
                  <form action={removeGroupTrainer} data-confirm>
                    {hidden}
                    <input type="hidden" name="user_id" value={tt.user_id} />
                    <button className="text-sm text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noTrainers")}</p>
        )}
        {canManage &&
          (trainerChoices.length ? (
            <form action={addGroupTrainer} className="flex gap-2">
              {hidden}
              <select name="user_id" required aria-label={t("trainers")} className="input flex-1" defaultValue="">
                <option value="" disabled>
                  {t("chooseTrainer")}
                </option>
                {trainerChoices.map((s) => (
                  <option key={s.user_id} value={s.user_id}>
                    {s.profile?.full_name} ({tr(s.role)})
                  </option>
                ))}
              </select>
              <button className="btn-primary">{t("add")}</button>
            </form>
          ) : (
            <p className="text-xs text-slate-500">{regional ? t("noRegionalTrainerChoices") : t("noTrainerChoices")}</p>
          ))}
      </section>
      )}

      {tab === "players" && (
      <section className="card flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">{t("players", { count: memberList.length })}</h2>
          {report && <span className="text-xs text-slate-500">{t("colHeads")}</span>}
        </div>
        {memberList.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {memberList.map((p, i) => {
              const r = perPlayer.get(p.id);
              return (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${AVATAR[i % AVATAR.length]}`} aria-hidden>
                  {p.first_name[0]}
                  {p.last_name[0]}
                </span>
                <Link href={`/players/${p.id}`} className="min-w-0 flex-1 truncate hover:text-brand">
                  <span className="font-semibold">
                    {p.first_name} {p.last_name}
                  </span>
                  {p.ranking && <span className="ml-1 font-mono text-xs text-slate-400">{p.ranking}</span>}
                  {ageOf(p.birth_date) && <span className="ml-1 text-xs text-slate-500">{ageOf(p.birth_date)}</span>}
                  {regional && p.club && <span className="text-xs text-slate-500"> · {p.club.name}</span>}
                </Link>
                {report && (
                  <>
                    <span className={`w-11 text-right text-sm tabular-nums ${r?.pct != null && r.pct < 60 ? "font-semibold text-red-500" : "text-slate-600"}`}>
                      {r?.pct == null ? "–" : `${r.pct}%`}
                    </span>
                    <span className="w-9 text-right text-sm tabular-nums text-amber-500">{r?.avg == null ? "–" : Number(r.avg).toFixed(1)}</span>
                  </>
                )}
                {canManage && (
                  <form action={removeGroupMember} data-confirm>
                    {hidden}
                    <input type="hidden" name="player_id" value={p.id} />
                    <button className="text-sm text-red-700 hover:underline" aria-label={`${t("remove")} ${p.first_name} ${p.last_name}`}>
                      ✕
                    </button>
                  </form>
                )}
              </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noPlayers")}</p>
        )}
        {canManage && regional && (
          <div className="flex flex-col gap-2">
            <form method="get" className="flex gap-2">
              <input
                name="q"
                defaultValue={q}
                placeholder={t("searchPlayer")}
                aria-label={t("searchPlayer")}
                className="input flex-1"
              />
              <button className="btn-secondary">{t("search")}</button>
            </form>
            <p className="text-xs text-slate-500">{t("searchHelp")}</p>
            {q && !found.length && <p className="text-sm text-slate-600">{t("noResults")}</p>}
            {!!found.length && (
              <ul className="flex flex-col divide-y divide-slate-100">
                {found.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {p.last_name} {p.first_name}
                      <span className="text-sm text-slate-500">
                        {" · "}
                        {[p.club_name, p.ranking, p.birth_year].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <form action={addGroupMember}>
                      {hidden}
                      <input type="hidden" name="player_id" value={p.id} />
                      <input type="hidden" name="q" value={q} />
                      <button className="text-sm text-brand hover:underline">{t("add")}</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {canManage &&
          !regional &&
          (playerChoices.length ? (
            <details className="rounded-lg border border-slate-200 p-2" open={memberList.length === 0}>
              <summary className="cursor-pointer text-sm font-medium text-brand">{t("tickPlayers", { count: playerChoices.length })}</summary>
              <form action={addGroupMember} className="mt-2 flex flex-col gap-2">
                {hidden}
                <p className="text-xs text-slate-500">{t("tickPlayersHelp")}</p>
                <ul className="grid max-h-96 gap-1 overflow-y-auto grid-cols-1 sm:grid-cols-2">
                  {playerChoices.map((p) => (
                    <li key={p.id}>
                      <label className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-slate-50">
                        <input type="checkbox" name="player_id" value={p.id} />
                        <span>
                          {p.last_name} {p.first_name}
                          <span className="text-xs text-slate-500">
                            {[p.ranking, p.birth_date?.slice(0, 4), p.member_number ? "TabT" : null].filter(Boolean).length
                              ? ` · ${[p.ranking, p.birth_date?.slice(0, 4)].filter(Boolean).join(" · ")}`
                              : ""}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <button className="btn-primary self-start">{t("addTicked")}</button>
              </form>
            </details>
          ) : (
            <p className="text-xs text-slate-500">{t("noPlayerChoices")}</p>
          ))}
      </section>
      )}

      {tab === "requests" && canPlan && requests.length > 0 && (
        <section id="requests" className="card flex flex-col gap-2 bg-amber-50 ring-amber-300">
          <h2 className="font-semibold">{t("requests", { count: requests.length })}</h2>
          <ul className="flex flex-col divide-y divide-amber-200">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <strong>{r.requester_name || r.requester_email}</strong>{" "}
                  {r.relation === "self" ? t("isPlayer") : t("isParentOf", { relation: t(`relation.${r.relation}`) })}{" "}
                  <strong>{r.player ? `${r.player.first_name} ${r.player.last_name}` : ""}</strong>
                  {r.requester_name && r.requester_email ? <span className="text-xs text-slate-500"> · {r.requester_email}</span> : null}
                </span>
                <span className="flex gap-2">
                  <form action={decideJoinRequest}>
                    {hidden}
                    <input type="hidden" name="request_id" value={r.id} />
                    <input type="hidden" name="approve" value="1" />
                    <button className="btn-primary px-3 py-1 text-sm">{t("approve")}</button>
                  </form>
                  <form action={decideJoinRequest}>
                    {hidden}
                    <input type="hidden" name="request_id" value={r.id} />
                    <input type="hidden" name="approve" value="0" />
                    <button className="btn-secondary px-3 py-1 text-sm">{t("reject")}</button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "invite" && invite && (
        <section id="invite" className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("inviteTitle")}</h2>
          <p className="text-sm text-slate-600">{t("inviteHelp")}</p>
          <div className="flex flex-wrap items-start gap-4">
            <div className="w-40 shrink-0 rounded bg-white p-1 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: invite.qr }} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <input readOnly value={invite.url} aria-label={t("inviteTitle")} className="input w-full font-mono text-xs" />
              <a href={invite.share} target="_blank" rel="noopener noreferrer" className="btn-primary self-start">
                {t("shareWhatsapp")}
              </a>
              <form action={resetInviteLink}>
                {hidden}
                <button className="text-xs text-slate-600 underline">{t("resetLink")}</button>
              </form>
            </div>
          </div>
        </section>
      )}

      {tab === "settings" && canManage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("settings")}</h2>
          <form action={renameGroup} className="flex flex-wrap gap-2">
            {hidden}
            <input name="name" required defaultValue={group.name} aria-label={t("name")} className="input min-w-48 flex-1" />
            <select name="kind" defaultValue={group.kind} aria-label={t("kind")} className="input">
              {GROUP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tk(k)}
                </option>
              ))}
            </select>
            <button className="btn-secondary">{t("save")}</button>
          </form>
          {group.club_id && (
            <form action={setTrialSpots} className="flex flex-col gap-1 border-t border-slate-100 pt-3 text-sm">
              {hidden}
              <label className="flex flex-wrap items-center gap-2">
                <span className="flex-1 font-medium">{to("trialSpots")}</span>
                <input name="trial_spots" type="number" min={0} max={20} defaultValue={group.trial_spots} className="input w-20" />
              </label>
              <p className="text-xs text-slate-500">{to("trialSpotsHelp")}</p>
              <button className="btn-secondary self-start">{t("save")}</button>
            </form>
          )}
          <details className="text-sm">
            <summary className="cursor-pointer text-red-700">{t("delete")}</summary>
            <form action={deleteGroup} className="mt-2 flex items-center gap-2">
              {hidden}
              <span className="text-slate-600">{t("deleteConfirm")}</span>
              <button className="rounded-lg bg-red-700 px-3 py-1 font-semibold text-white">{t("deleteYes")}</button>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
