import { rankingStrength } from "@/lib/club";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { ClosedDays } from "@/components/closed-days";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import {
  addPlayer,
  copyGroupsToSeason,
  assignRole,
  createGroup,
  removeRole,
  setPlayerActive,
  withdrawInvitation,
} from "../actions";
import { cancelErasure, confirmErasure } from "../../privacy/actions";

const CLUB_ROLES = ["club_manager", "head_trainer", "trainer", "coach", "sparring", "tournament_leader"] as const;
const GROUP_KINDS = ["youth", "development", "competition", "recreational", "other"] as const;

type Staff = { id: string; role: string; profile: { full_name: string | null; email: string | null } | null };
type Player = {
  id: string;
  first_name: string;
  last_name: string;
  birth_date: string | null;
  ranking: string | null;
  member_number: string | null;
  active: boolean;
};

export default async function ClubPage({ params, searchParams }: PageProps<"/clubs/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const msg = sp.msg;
  const tab = await pickTab(sp, `/clubs/${id}`, ["groups", "staff", "players", "erasures", "closed"]);
  const t = await getTranslations("club");
  const tr = await getTranslations("roles");
  const tk = await getTranslations("groupKind");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const { data: club } = await supabase
    .from("club")
    .select("id, name, city, tabt_code, province(name)")
    .eq("id", id)
    .maybeSingle();
  if (!club) notFound();

  const { data: canReport } = await supabase.rpc("can_view_club_report", { p_club: id });
  const { data: canClose } = await supabase.rpc("can_edit_closed_days", { p_group: null, p_club: id, p_province: null });
  const { data: canManage } = await supabase.rpc("can_assign_role", {
    p_role: "trainer",
    p_federation: null,
    p_wing: null,
    p_province: null,
    p_club: id,
  });

  const [{ data: staff }, { data: invitations }, { data: players }, { data: groups }] = await Promise.all([
    supabase.from("role_assignment").select("id, role, profile(full_name, email)").eq("club_id", id).order("role"),
    supabase.from("invitation").select("id, email, role").eq("club_id", id).is("accepted_at", null).order("created_at"),
    supabase
      .from("player")
      .select("id, first_name, last_name, birth_date, ranking, member_number, active")
      .eq("club_id", id)
      .order("last_name")
      .order("first_name"),
    supabase
      .from("training_group")
      .select("id, name, kind, season!inner(is_current), group_member(count)")
      .eq("club_id", id)
      .eq("season.is_current", true)
      .order("name"),
  ]);

  type Erasure = { request_id: string; player_label: string; reason: string | null; requested_at: string; confirmed_at: string | null; purge_after: string | null };
  const { data: erasureData } = canManage ? await supabase.rpc("pending_erasures", { p_club: id }) : { data: [] };
  const erasures = (erasureData ?? []) as Erasure[];
  const province = club.province as unknown as { name: string } | null;
  const hidden = <input type="hidden" name="club_id" value={id} />;
  const { data: seasons } = canManage
    ? await supabase.from("season").select("id, name, starts_on, is_current").order("starts_on")
    : { data: [] };
  const currentStart = (seasons ?? []).find((s) => s.is_current)?.starts_on ?? "";
  const nextSeasons = (seasons ?? []).filter((s) => !s.is_current && s.starts_on > currentStart);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{club.name}</h1>
          <p className="text-sm text-slate-600">
            {[province?.name, club.city, club.tabt_code].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {tab && <TabBack href={`/clubs/${id}`} label={t("overview")} tab={tab} />}
      <Flash msg={msg} />

      {!tab && (
        <Tiles
          items={[
            { href: `/clubs/${id}?tab=groups`, title: t("groups"), sub: t("groupCount", { count: groups?.length ?? 0 }), icon: "groups", tone: "violet" },
            { href: `/clubs/${id}?tab=staff`, title: t("staff"), sub: t("peopleCount", { count: staff?.length ?? 0 }), icon: "user", tone: "blue" },
            { href: `/clubs/${id}?tab=players`, title: t("playersTile"), sub: t("playerCount", { count: players?.length ?? 0 }), icon: "list", tone: "teal" },
            { href: `/trainings`, title: t("trainingsTile"), icon: "trainings", tone: "teal" },
            { href: `/clubs/${id}/stats`, title: t("stats"), icon: "chart", tone: "slate" },
            { href: `/clubs/${id}?tab=closed`, title: t("closedDays"), icon: "trainings", tone: "amber" },
            canManage && { href: `/tournaments`, title: t("tournaments"), icon: "trophy", tone: "amber" },
            canReport && { href: `/clubs/${id}/report`, title: t("report"), icon: "print", tone: "slate" },
            erasures.length > 0 && { href: `/clubs/${id}?tab=erasures`, title: t("erasures"), icon: "lock", tone: "rose", badge: erasures.length },
          ]}
        />
      )}

      {tab === "closed" && <ClosedDays scope="club" scopeId={id} back={`/clubs/${id}?tab=closed`} canEdit={!!canClose} />}

      {tab === "erasures" && erasures.length > 0 && (
        <section className="card flex flex-col gap-2 border-red-200">
          <h2 className="font-semibold text-red-800">{t("erasures")}</h2>
          <p className="text-xs text-slate-600">{t("erasuresHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {erasures.map((e) => (
              <li key={e.request_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <div className="font-medium">{e.player_label}</div>
                  <div className="text-slate-500">
                    {e.confirmed_at && e.purge_after
                      ? t("erasureScheduled", { date: format.dateTime(new Date(e.purge_after), { dateStyle: "medium" }) })
                      : t("erasureAsked", { date: format.dateTime(new Date(e.requested_at), { dateStyle: "medium" }) })}
                    {e.reason ? ` · ${e.reason}` : ""}
                  </div>
                </div>
                <div className="flex gap-2">
                  {!e.confirmed_at && (
                    <form action={confirmErasure}>
                      <input type="hidden" name="request_id" value={e.request_id} />
                      <input type="hidden" name="back" value={`/clubs/${id}`} />
                      <button className="rounded-lg bg-red-700 px-3 py-1 font-semibold text-white">{t("erasureConfirm")}</button>
                    </form>
                  )}
                  <form action={cancelErasure}>
                    <input type="hidden" name="request_id" value={e.request_id} />
                    <input type="hidden" name="back" value={`/clubs/${id}`} />
                    <button className="btn-secondary px-3 py-1">{t("erasureCancel")}</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Groups */}
      {tab === "groups" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("groups")}</h2>
        {groups?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {groups.map((g) => {
              const count = (g.group_member as unknown as { count: number }[])[0]?.count ?? 0;
              return (
                <li key={g.id}>
                  <Link href={`/groups/${g.id}`} className="flex justify-between gap-2 py-2 hover:text-brand">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-sm text-slate-500">
                      {tk(g.kind)} · {t("playerCount", { count })}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noGroups")}</p>
        )}
        {canManage && (
          <form action={createGroup} className="flex flex-wrap gap-2">
            {hidden}
            <input name="name" required placeholder={t("groupName")} aria-label={t("groupName")} className="input flex-1" />
            <select name="kind" aria-label={t("groupKind")} className="input" defaultValue="youth">
              {GROUP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tk(k)}
                </option>
              ))}
            </select>
            <button className="btn-primary">{t("addGroup")}</button>
          </form>
        )}
        {canManage && nextSeasons.length > 0 && !!groups?.length && (
          <form action={copyGroupsToSeason} className="flex flex-col gap-2 border-t border-slate-100 pt-3">
            {hidden}
            <h3 className="text-sm font-semibold">{t("copyGroups")}</h3>
            <p className="text-xs text-slate-500">{t("copyGroupsHelp")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <select name="season_id" aria-label={t("copyGroups")} className="input">
                {nextSeasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" name="members" defaultChecked /> {t("copyMembers")}
              </label>
              <button className="btn-secondary">{t("copyGroupsButton")}</button>
            </div>
          </form>
        )}
      </section>
      )}

      {/* People with a role */}
      {tab === "staff" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("staff")}</h2>
        {staff?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {(staff as unknown as Staff[]).map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <div>
                  <div className="font-medium">{s.profile?.full_name || s.profile?.email}</div>
                  <div className="text-sm text-slate-500">
                    {tr(s.role)} · {s.profile?.email}
                  </div>
                </div>
                {canManage && (
                  <form action={removeRole}>
                    {hidden}
                    <input type="hidden" name="id" value={s.id} />
                    <button className="text-sm text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noStaff")}</p>
        )}

        {!!invitations?.length && (
          <div>
            <h3 className="text-sm font-semibold text-slate-600">{t("invitations")}</h3>
            <ul className="flex flex-col divide-y divide-slate-100">
              {invitations.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    {i.email} · {tr(i.role)}
                  </span>
                  {canManage && (
                    <form action={withdrawInvitation}>
                      {hidden}
                      <input type="hidden" name="id" value={i.id} />
                      <button className="text-red-700 hover:underline">{t("withdraw")}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {canManage && (
          <form action={assignRole} className="flex flex-col gap-2">
            {hidden}
            <div className="flex flex-wrap gap-2">
              <input
                name="email"
                type="email"
                required
                placeholder={t("email")}
                aria-label={t("email")}
                className="input flex-1"
              />
              <select name="role" aria-label={t("role")} className="input" defaultValue="trainer">
                {CLUB_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {tr(r)}
                  </option>
                ))}
              </select>
              <button className="btn-primary">{t("addPerson")}</button>
            </div>
            <p className="text-xs text-slate-500">{t("inviteHelp")}</p>
          </form>
        )}
      </section>
      )}

      {/* Players */}
      {tab === "players" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("players", { count: players?.length ?? 0 })}</h2>
        {players?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {[...(players as Player[])].sort((a, b) => rankingStrength(a.ranking) - rankingStrength(b.ranking) || a.last_name.localeCompare(b.last_name)).map((p) => (
              <li key={p.id} className={`flex items-center justify-between gap-2 py-2 ${p.active ? "" : "opacity-50"}`}>
                <div>
                  <Link href={`/players/${p.id}`} className="font-medium hover:text-brand">
                    {p.last_name} {p.first_name}
                  </Link>
                  <div className="text-sm text-slate-500">
                    {[p.ranking, p.birth_date?.slice(0, 4), p.member_number].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {canManage && (
                  <form action={setPlayerActive}>
                    {hidden}
                    <input type="hidden" name="id" value={p.id} />
                    <input type="hidden" name="active" value={String(!p.active)} />
                    <button className="text-sm text-slate-600 hover:underline">
                      {p.active ? t("deactivate") : t("activate")}
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noPlayers")}</p>
        )}

        {canManage && (
          <form action={addPlayer} className="grid gap-2 grid-cols-1 sm:grid-cols-3">
            {hidden}
            <input name="first_name" required placeholder={t("firstName")} aria-label={t("firstName")} className="input" />
            <input name="last_name" required placeholder={t("lastName")} aria-label={t("lastName")} className="input" />
            <label className="flex flex-col text-xs text-slate-600">
              {t("birthDate")}
              <input name="birth_date" type="date" className="input" />
            </label>
            <input name="ranking" placeholder={t("ranking")} aria-label={t("ranking")} className="input" />
            <input name="member_number" placeholder={t("memberNumber")} aria-label={t("memberNumber")} className="input" />
            <label className="flex items-center gap-2 text-sm">
              <input name="left_handed" type="checkbox" /> {t("leftHanded")}
            </label>
            <button className="btn-primary sm:col-span-3">{t("addPlayer")}</button>
          </form>
        )}
      </section>
      )}
    </div>
  );
}
