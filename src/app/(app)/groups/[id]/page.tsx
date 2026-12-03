import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import {
  addGroupMember,
  addGroupTrainer,
  deleteGroup,
  removeGroupMember,
  removeGroupTrainer,
  renameGroup,
} from "../../clubs/actions";
import { openGroupChat } from "../../chat/actions";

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
type Trainer = { user_id: string; profile: { full_name: string | null; email: string | null } | null };
type Staff = { user_id: string; role: string; profile: { full_name: string | null; email: string | null } | null };

export default async function GroupPage({ params, searchParams }: PageProps<"/groups/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const msg = sp.msg;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const t = await getTranslations("group");
  const tk = await getTranslations("groupKind");
  const tr = await getTranslations("roles");
  const { supabase } = await requireUser();

  const { data: group } = await supabase
    .from("training_group")
    .select("id, name, kind, club_id, province_id, wing_id, club(name), province(name), wing(name), season(name)")
    .eq("id", id)
    .maybeSingle();
  if (!group) notFound();

  const [{ data: canManage }, { data: members }, { data: trainers }] = await Promise.all([
    supabase.rpc("can_manage_group", { p_group: id }),
    supabase
      .from("group_member")
      .select("player(id, first_name, last_name, ranking, birth_date, club(name))")
      .eq("group_id", id),
    supabase.from("group_trainer").select("user_id, profile(full_name, email)").eq("group_id", id),
  ]);

  const memberList = ((members ?? []) as unknown as Member[])
    .map((m) => m.player)
    .filter((p): p is NonNullable<Member["player"]> => !!p)
    .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  const trainerList = (trainers ?? []) as unknown as Trainer[];

  // Choices for the add forms: active club players not yet in the group, club staff who train.
  let playerChoices: { id: string; first_name: string; last_name: string }[] = [];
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
    let staffQuery = supabase.from("role_assignment").select("user_id, role, profile(full_name, email)");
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
        .select("id, first_name, last_name")
        .eq("club_id", group.club_id)
        .eq("active", true)
        .order("last_name"),
      supabase
        .from("role_assignment")
        .select("user_id, role, profile(full_name, email)")
        .eq("club_id", group.club_id)
        .in("role", ["head_trainer", "trainer", "club_manager"]),
    ]);
    const inGroup = new Set(memberList.map((p) => p.id));
    playerChoices = (clubPlayers ?? []).filter((p) => !inGroup.has(p.id));
    trainerChoices = uniqueStaff((staff ?? []) as unknown as Staff[]);
  }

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
        <h1 className="text-2xl font-bold">{group.name}</h1>
        <p className="text-sm text-slate-600">
          {tk(group.kind)} · {owner?.name} · {season?.name}
        </p>
      </div>
      <Flash msg={msg} />
      <form action={openGroupChat}>
        <input type="hidden" name="group_id" value={id} />
        <button className="btn-secondary">💬 {t("chat")}</button>
      </form>

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("trainers")}</h2>
        {trainerList.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {trainerList.map((tt) => (
              <li key={tt.user_id} className="flex items-center justify-between gap-2 py-2">
                <span>{tt.profile?.full_name || tt.profile?.email}</span>
                {canManage && (
                  <form action={removeGroupTrainer}>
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
                    {s.profile?.full_name || s.profile?.email} ({tr(s.role)})
                  </option>
                ))}
              </select>
              <button className="btn-primary">{t("add")}</button>
            </form>
          ) : (
            <p className="text-xs text-slate-500">{regional ? t("noRegionalTrainerChoices") : t("noTrainerChoices")}</p>
          ))}
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("players", { count: memberList.length })}</h2>
        {memberList.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {memberList.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {p.last_name} {p.first_name}
                  {p.ranking && <span className="text-sm text-slate-500"> · {p.ranking}</span>}
                  {regional && p.club && <span className="text-sm text-slate-500"> · {p.club.name}</span>}
                </span>
                {canManage && (
                  <form action={removeGroupMember}>
                    {hidden}
                    <input type="hidden" name="player_id" value={p.id} />
                    <button className="text-sm text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </li>
            ))}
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
            <form action={addGroupMember} className="flex gap-2">
              {hidden}
              <select name="player_id" required aria-label={t("players", { count: 0 })} className="input flex-1" defaultValue="">
                <option value="" disabled>
                  {t("choosePlayer")}
                </option>
                {playerChoices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.last_name} {p.first_name}
                  </option>
                ))}
              </select>
              <button className="btn-primary">{t("add")}</button>
            </form>
          ) : (
            <p className="text-xs text-slate-500">{t("noPlayerChoices")}</p>
          ))}
      </section>

      {canManage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("settings")}</h2>
          <form action={renameGroup} className="flex flex-wrap gap-2">
            {hidden}
            <input name="name" required defaultValue={group.name} aria-label={t("name")} className="input flex-1" />
            <select name="kind" defaultValue={group.kind} aria-label={t("kind")} className="input">
              {GROUP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tk(k)}
                </option>
              ))}
            </select>
            <button className="btn-secondary">{t("save")}</button>
          </form>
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
