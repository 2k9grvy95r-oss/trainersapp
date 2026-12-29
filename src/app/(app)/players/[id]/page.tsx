import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { FitnessHistory } from "@/components/fitness-history";
import { SelfCompare } from "@/components/self-rating";
import { siteUrl } from "@/lib/site";
import { Flash } from "@/components/flash";
import { CONSENT_TYPES, RELATIONSHIPS } from "@/lib/consent";
import { addGuardian, createInvitation, removeGuardian } from "../../privacy/actions";
import { setPlayerDetails, setPlayerLogin } from "../../clubs/actions";
import { openDirectChat } from "../../chat/actions";
import { AuditTrail } from "@/components/audit-trail";
import { PlayerTracking } from "@/components/player-tracking";
import { PlayerAnalysis } from "@/components/player-analysis";
import { PlayerDashboard } from "@/components/dashboard";
import { PlayerGoals } from "@/components/player-goals";
import { RankingHistory } from "@/components/ranking-history";
import { PointsHistory } from "@/components/points-history";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { membersUrl } from "@/lib/books";
import { MembersCloud } from "@/components/members-cloud";
import { bookYear } from "@/lib/club";
import { ageCategory, type Membership } from "@/lib/member-status";
import { todayBrussels } from "@/lib/volunteer";

type Guardian = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  relationship: string;
  is_primary: boolean;
  user_id: string | null;
};

export default async function PlayerPage({ params, searchParams }: PageProps<"/players/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const invite = typeof sp.invite === "string" ? sp.invite : null;
  const inviteGuardian = typeof sp.guardian === "string" ? sp.guardian : null;
  const tab = invite ? "details" : await pickTab(sp, `/players/${id}`, ["numbers", "tracking", "analysis", "goals", "tests", "details", "privacy"]);
  const t = await getTranslations("player");
  const ttg = await getTranslations("together");
  const tc = await getTranslations("consentTypes");
  const trel = await getTranslations("relationship");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const { data: player } = await supabase
    .from("player")
    .select("id, first_name, last_name, birth_date, ranking, member_number, membership, left_handed, login_email, user_id, club_id, club(name)")
    .eq("id", id)
    .maybeSingle();
  if (!player) notFound();

  const [{ data: canManage }, { data: details }, { data: guardians }, { data: consents }, { data: access }] = await Promise.all([
    supabase.rpc("is_club_manager_of_player", { p_player: id }),
    supabase.rpc("can_view_player_details", { p_player: id }),
    supabase.from("guardian").select("id, first_name, last_name, email, relationship, is_primary, user_id").eq("player_id", id).order("created_at"),
    supabase.from("current_consent").select("consent_type, active, granted_at, expires_at").eq("player_id", id),
    supabase.rpc("player_access", { p_player: id }),
  ]);
  // Managed only in the club's Nextcloud: here to see.
  const cloud = await membersUrl(supabase, player.club_id);
  const consentByType = new Map((consents ?? []).map((c) => [c.consent_type as string, c]));
  const ts = await getTranslations("memberStatus");
  const age = details ? ageCategory(player.birth_date, bookYear(todayBrussels())) : null;
  const membership = player.membership as Membership | null;
  const club = player.club as unknown as { name: string } | null;
  const base = await siteUrl();
  const inviteUrl = invite ? `${base}/consent/${invite}` : null;
  const inviteFor = ((guardians ?? []) as Guardian[]).find((g) => g.id === inviteGuardian);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/clubs/${player.club_id}`} className="text-sm text-brand hover:underline">
          ← {club?.name}
        </Link>
        <h1 className="page-title">
          {player.first_name} {player.last_name}
        </h1>
        <p className="page-sub">
          {[player.ranking, player.member_number, details && player.birth_date ? format.dateTime(new Date(player.birth_date), { dateStyle: "medium" }) : null,
            age && ts(`age_${age}`), details && membership && ts(membership)]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {tab && <TabBack href={`/players/${id}`} label={t("overview")} tab={tab} />}
      <Flash msg={sp.msg} />

      {!tab && (
        <Tiles
          items={[
            details && { href: `/players/${id}?tab=numbers`, title: t("numbersTile"), sub: t("numbersSub"), icon: "chart", tone: "slate" },
            details && { href: `/players/${id}?tab=tracking`, title: t("trackingTile"), sub: t("trackingSub"), icon: "star", tone: "amber" },
            details && { href: `/players/${id}?tab=analysis`, title: t("analysisTile"), sub: t("analysisSub"), icon: "target", tone: "teal" },
            details && { href: `/players/${id}?tab=goals`, title: t("goalsTile"), icon: "target", tone: "violet" },
            details && { href: `/players/${id}?tab=tests`, title: ttg("tests"), sub: ttg("testsPlayerSub"), icon: "chart", tone: "rose" },
            details && { href: `/players/${id}/stats`, title: t("stats"), icon: "trophy", tone: "amber" },
            details && { href: `/players/${id}/h2h`, title: t("h2h"), icon: "groups", tone: "violet" },
            details && { href: `/players/${id}/report`, title: t("report"), icon: "print", tone: "slate" },
            access === "staff" && { title: t("chat"), icon: "chat", tone: "blue", form: { action: openDirectChat, fields: { player_id: id } } },
            (access === "staff" || canManage || (guardians?.length ?? 0) > 0) && { href: `/players/${id}?tab=details`, title: t("detailsTile"), sub: t("detailsSub"), icon: "user", tone: "blue" },
            details && { href: `/players/${id}?tab=privacy`, title: t("privacyTile"), sub: t("privacySub"), icon: "shield", tone: "rose" },
          ]}
        />
      )}
      {!tab && !details && <RankingHistory supabase={supabase} playerId={id} />}

      {tab === "numbers" && details && <PlayerDashboard supabase={supabase} playerId={id} />}
      {tab === "numbers" && <RankingHistory supabase={supabase} playerId={id} />}
      {tab === "numbers" && <PointsHistory supabase={supabase} playerId={id} />}
      {tab === "analysis" && details && <PlayerAnalysis supabase={supabase} playerId={id} staff={access === "staff"} />}
      {tab === "goals" && details && <PlayerGoals supabase={supabase} playerId={id} staff={access === "staff"} />}
      {tab === "tests" && details && <FitnessHistory supabase={supabase} playerId={id} staff={access === "staff"} />}
      {tab === "tracking" && details && <SelfCompare supabase={supabase} playerId={id} />}
      {tab === "tracking" && details && <PlayerTracking supabase={supabase} playerId={id} access={access as string | null} />}

      {tab === "details" && access === "staff" && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("detailsTitle")}</h2>
          <p className="text-sm text-slate-600">{t(cloud ? "detailsCloud" : "detailsHelp")}</p>
          <form action={setPlayerDetails} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="player_id" value={id} />
            <label className="flex flex-col text-xs text-slate-600">
              {t("birthDate")}
              <input name="birth_date" type="date" defaultValue={player.birth_date ?? ""} readOnly={!!cloud} className="input" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input name="left_handed" type="checkbox" defaultChecked={player.left_handed} /> {t("leftHanded")}
            </label>
            <button className="btn-secondary">{t("save")}</button>
          </form>
        </section>
      )}

      {tab === "details" && canManage && cloud && <MembersCloud url={cloud} />}
      {tab === "details" && canManage && !cloud && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("ownLogin")}</h2>
          <p className="text-sm text-slate-600">{player.user_id ? t("loginLinked") : t("loginHelp")}</p>
          <form action={setPlayerLogin} className="flex gap-2">
            <input type="hidden" name="player_id" value={id} />
            <input
              name="login_email"
              type="email"
              defaultValue={player.login_email ?? ""}
              placeholder={t("playerEmail")}
              aria-label={t("playerEmail")}
              className="input flex-1"
            />
            <button className="btn-secondary">{t("save")}</button>
          </form>
        </section>
      )}

      {tab === "details" && (canManage || (guardians?.length ?? 0) > 0) && (
        <section id="guardians" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("guardians")}</h2>
          {inviteUrl && inviteFor && (
            <div className="rounded-lg bg-emerald-50 p-3 text-sm">
              <p className="font-semibold">{t("inviteReady", { name: `${inviteFor.first_name} ${inviteFor.last_name}` })}</p>
              <p className="mt-1 break-all font-mono text-xs">{inviteUrl}</p>
              <p className="mt-1 text-slate-600">{t("inviteHelp")}</p>
              <a
                className="mt-2 inline-block text-brand underline"
                href={`mailto:${inviteFor.email}?subject=${encodeURIComponent(t("mailSubject"))}&body=${encodeURIComponent(
                  t("mailBody", { child: player.first_name, url: inviteUrl }),
                )}`}
              >
                {t("openMail")}
              </a>
            </div>
          )}
          {guardians?.length ? (
            <ul className="flex flex-col divide-y divide-slate-100">
              {(guardians as Guardian[]).map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">
                      {g.first_name} {g.last_name} {g.is_primary && <span className="text-xs text-brand">· {t("primary")}</span>}
                    </div>
                    <div className="text-sm text-slate-500">
                      {trel(g.relationship)} · {g.email} · {g.user_id ? t("hasAccount") : t("noAccount")}
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex gap-3 text-sm">
                      <form action={createInvitation}>
                        <input type="hidden" name="player_id" value={id} />
                        <input type="hidden" name="guardian_id" value={g.id} />
                        <button className="text-brand hover:underline">{t("createInvite")}</button>
                      </form>
                      {!cloud && (
                        <form action={removeGuardian} data-confirm>
                          <input type="hidden" name="player_id" value={id} />
                          <input type="hidden" name="guardian_id" value={g.id} />
                          <button className="text-red-700 hover:underline">{t("remove")}</button>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("noGuardians")}</p>
          )}
          {canManage && !cloud && (
            <form action={addGuardian} className="grid gap-2 grid-cols-1 sm:grid-cols-2">
              <input type="hidden" name="player_id" value={id} />
              <input name="first_name" required placeholder={t("firstName")} aria-label={t("firstName")} className="input" />
              <input name="last_name" required placeholder={t("lastName")} aria-label={t("lastName")} className="input" />
              <input name="email" type="email" required placeholder={t("email")} aria-label={t("email")} className="input" />
              <select name="relationship" defaultValue="mother" aria-label={t("relationship")} className="input">
                {RELATIONSHIPS.map((r) => (
                  <option key={r} value={r}>
                    {trel(r)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="is_primary" /> {t("primary")}
              </label>
              <button className="btn-primary">{t("addGuardian")}</button>
            </form>
          )}
        </section>
      )}

      {tab === "privacy" && details && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("consents")}</h2>
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {CONSENT_TYPES.map((type) => {
              const c = consentByType.get(type);
              return (
                <li key={type} className="flex justify-between gap-2 py-1.5">
                  <span>{tc(type)}</span>
                  <span className={c?.active ? "text-emerald-700" : "text-slate-500"}>
                    {c?.active
                      ? t("consentUntil", { date: format.dateTime(new Date(c.expires_at), { dateStyle: "medium" }) })
                      : t("consentNo")}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-slate-500">{t("consentHelp")}</p>
        </section>
      )}


      {tab === "privacy" && canManage && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("personalData")}</h2>
          <a href={`/privacy/export/${id}`} className="btn-secondary self-start">
            {t("export")}
          </a>
          <AuditTrail supabase={supabase} playerId={id} />
        </section>
      )}
    </div>
  );
}
