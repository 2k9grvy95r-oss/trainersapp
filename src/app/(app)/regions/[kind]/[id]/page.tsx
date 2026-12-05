import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { ClosedDays } from "@/components/closed-days";
import {
  assignRegionalRole,
  createRegionalGroup,
  removeRegionalRole,
  withdrawRegionalInvitation,
} from "../../actions";

const GROUP_KINDS = ["youth", "development", "competition", "recreational", "other"] as const;
const ROLES = {
  province: ["provincial_trainer", "provincial_manager"],
  wing: ["technical_director"],
} as const;

type Staff = { id: string; role: string; profile: { full_name: string | null; email: string | null } | null };

// One province or wing: its selection groups and the people with a role there.
export default async function RegionPage({ params, searchParams }: PageProps<"/regions/[kind]/[id]">) {
  const { kind, id } = await params;
  const { msg } = await searchParams;
  if (kind !== "province" && kind !== "wing") notFound();
  const t = await getTranslations("regions");
  const tc = await getTranslations("club");
  const tr = await getTranslations("roles");
  const tk = await getTranslations("groupKind");
  const { supabase } = await requireUser();
  const column = kind === "province" ? "province_id" : "wing_id";

  const { data: region } = await supabase
    .from(kind)
    .select(kind === "province" ? "id, name, wing(name)" : "id, name")
    .eq("id", id)
    .maybeSingle();
  if (!region) notFound();
  const regionRow = region as unknown as { id: string; name: string; wing?: { name: string } | null };

  const [{ data: canManage }, { data: groups }, { data: staff }, { data: invitations }, ...allowed] = await Promise.all([
    supabase.rpc(kind === "province" ? "can_lead_province" : "can_lead_wing", kind === "province" ? { p_province: id } : { p_wing: id }),
    supabase
      .from("training_group")
      .select("id, name, kind, season!inner(is_current), group_member(count)")
      .eq(column, id)
      .eq("season.is_current", true)
      .order("name"),
    supabase.from("role_assignment").select("id, role, profile(full_name, email)").eq(column, id).order("role"),
    supabase.from("invitation").select("id, email, role").eq(column, id).is("accepted_at", null).order("created_at"),
    ...ROLES[kind].map((role) =>
      supabase.rpc("can_assign_role", {
        p_role: role,
        p_federation: null,
        p_wing: kind === "wing" ? id : null,
        p_province: kind === "province" ? id : null,
        p_club: null,
      }),
    ),
  ]);
  const assignable = ROLES[kind].filter((_, i) => allowed[i]?.data === true);
  const hidden = (
    <>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="region_id" value={id} />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/regions" className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="page-title">{regionRow.name}</h1>
          <Link href={`/regions/${kind}/${id}/report`} className="btn-secondary">
            📊 {t("report")}
          </Link>
        </div>
        <p className="text-sm text-slate-600">
          {kind === "province" ? t("province", { wing: regionRow.wing?.name ?? "" }) : t("wing")}
        </p>
      </div>
      <Flash msg={msg} />

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("groups")}</h2>
        <p className="text-xs text-slate-500">{t("groupsHelp")}</p>
        {groups?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {groups.map((g) => {
              const count = (g.group_member as unknown as { count: number }[])[0]?.count ?? 0;
              return (
                <li key={g.id}>
                  <Link href={`/groups/${g.id}`} className="flex justify-between gap-2 py-2 hover:text-brand">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-sm text-slate-500">
                      {tk(g.kind)} · {tc("playerCount", { count })}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{tc("noGroups")}</p>
        )}
        {canManage && (
          <form action={createRegionalGroup} className="flex flex-wrap gap-2">
            {hidden}
            <input name="name" required placeholder={tc("groupName")} aria-label={tc("groupName")} className="input flex-1" />
            <select name="group_kind" aria-label={tc("groupKind")} className="input" defaultValue="competition">
              {GROUP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tk(k)}
                </option>
              ))}
            </select>
            <button className="btn-primary">{tc("addGroup")}</button>
          </form>
        )}
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{tc("staff")}</h2>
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
                {(assignable as readonly string[]).includes(s.role) && (
                  <form action={removeRegionalRole}>
                    {hidden}
                    <input type="hidden" name="id" value={s.id} />
                    <button className="text-sm text-red-700 hover:underline">{tc("remove")}</button>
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
            <h3 className="text-sm font-semibold text-slate-600">{tc("invitations")}</h3>
            <ul className="flex flex-col divide-y divide-slate-100">
              {invitations.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    {i.email} · {tr(i.role)}
                  </span>
                  <form action={withdrawRegionalInvitation}>
                    {hidden}
                    <input type="hidden" name="id" value={i.id} />
                    <button className="text-red-700 hover:underline">{tc("withdraw")}</button>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}

        {assignable.length > 0 && (
          <form action={assignRegionalRole} className="flex flex-col gap-2">
            {hidden}
            <div className="flex flex-wrap gap-2">
              <input
                name="email"
                type="email"
                required
                placeholder={tc("email")}
                aria-label={tc("email")}
                className="input flex-1"
              />
              <select name="role" aria-label={tc("role")} className="input" defaultValue={assignable[0]}>
                {assignable.map((r) => (
                  <option key={r} value={r}>
                    {tr(r)}
                  </option>
                ))}
              </select>
              <button className="btn-primary">{tc("addPerson")}</button>
            </div>
            <p className="text-xs text-slate-500">{tc("inviteHelp")}</p>
          </form>
        )}
      </section>
      {kind === "province" && <ClosedDays scope="province" scopeId={id} back={`/regions/province/${id}`} canEdit={!!canManage} />}
    </div>
  );
}
