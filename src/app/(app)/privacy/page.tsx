import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { CONSENT_TYPES } from "@/lib/consent";
import { cancelErasure, requestErasure, saveConsents } from "./actions";
import { AuditTrail } from "@/components/audit-trail";

// Meer > Privacy & GDPR: for parents, guardians and players from 16.
export default async function PrivacyPage({ searchParams }: PageProps<"/privacy">) {
  const { msg } = await searchParams;
  const t = await getTranslations("privacy");
  const tc = await getTranslations("consentTypes");
  const tr = await getTranslations("roles");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  // Players this user may decide consents for (own children, own profile from 16), in one query.
  const { data: mine } = await supabase.rpc("my_consent_players");
  const players = ((mine ?? []) as { id: string; first_name: string; last_name: string; club_name: string | null }[]).map(
    (p) => ({ id: p.id, first_name: p.first_name, last_name: p.last_name, club: p.club_name ? { name: p.club_name } : null }),
  );

  const { data: version } = await supabase.rpc("current_privacy_version");

  const details = await Promise.all(
    players.map(async (p) => {
      const [{ data: consents }, { data: access }, { data: erasure }] = await Promise.all([
        supabase.from("current_consent").select("consent_type, active, granted_at, expires_at").eq("player_id", p.id),
        supabase.rpc("player_access_overview", { p_player: p.id }),
        supabase
          .from("erasure_request")
          .select("id, requested_at, confirmed_at, purge_after")
          .eq("player_id", p.id)
          .is("cancelled_at", null)
          .is("done_at", null)
          .maybeSingle(),
      ]);
      return {
        player: p,
        consents: new Map((consents ?? []).map((c) => [c.consent_type as string, c])),
        access: access ?? [],
        erasure,
      };
    }),
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro", { version: version ?? 1 })}</p>
      </div>
      <Flash msg={msg} />

      {!players.length && <p className="card text-slate-600">{t("none")}</p>}

      {details.map(({ player, consents, access, erasure }) => {
        const club = player.club as unknown as { name: string } | null;
        return (
          <section key={player.id} id={`player-${player.id}`} className="card flex flex-col gap-4">
            <h2 className="text-lg font-semibold">
              {player.first_name} {player.last_name}
              <span className="text-sm font-normal text-slate-500"> · {club?.name}</span>
            </h2>

            <form action={saveConsents} className="flex flex-col gap-2">
              <input type="hidden" name="player_id" value={player.id} />
              <h3 className="font-semibold">{t("consents")}</h3>
              <ul className="flex flex-col gap-2">
                {CONSENT_TYPES.map((type) => {
                  const c = consents.get(type);
                  return (
                    <li key={type}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" name={type} defaultChecked={!!c?.active} className="mt-1" />
                        <span>
                          <span className="font-medium">{tc(type)}</span>
                          <span className="block text-xs text-slate-500">{tc(`${type}_help`)}</span>
                          {c?.active && c.expires_at && (
                            <span className="block text-xs text-emerald-700">
                              {t("validUntil", { date: format.dateTime(new Date(c.expires_at), { dateStyle: "medium" }) })}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-slate-500">{t("evidence")}</p>
              <button className="btn-primary self-start">{t("save")}</button>
            </form>

            <div>
              <h3 className="font-semibold">{t("whoHasAccess")}</h3>
              {access.length ? (
                <ul className="text-sm">
                  {access.map((a: { role: string; person: string; scope: string }, i: number) => (
                    <li key={i}>
                      {a.person} · {tr(a.role)} · {a.scope}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-600">{t("noAccess")}</p>
              )}
              <p className="mt-1 text-xs text-slate-500">{t("outsideClub")}</p>
            </div>

            <div className="flex flex-col gap-2">
              <a href={`/privacy/export/${player.id}`} className="btn-secondary self-start">
                {t("export")}
              </a>
              <p className="text-xs text-slate-500">{t("exportHelp")}</p>
              <AuditTrail supabase={supabase} playerId={player.id} />
            </div>

            <details className="text-sm">
              <summary className="cursor-pointer font-semibold text-red-700">{t("erasure")}</summary>
              {erasure ? (
                <div className="mt-2 flex flex-col gap-2">
                  <p>
                    {erasure.confirmed_at && erasure.purge_after
                      ? t("erasureConfirmedOn", { date: format.dateTime(new Date(erasure.purge_after), { dateStyle: "medium" }) })
                      : t("erasureWaiting")}
                  </p>
                  <form action={cancelErasure}>
                    <input type="hidden" name="request_id" value={erasure.id} />
                    <button className="btn-secondary">{t("erasureCancel")}</button>
                  </form>
                </div>
              ) : (
                <form action={requestErasure} className="mt-2 flex flex-col gap-2">
                  <input type="hidden" name="player_id" value={player.id} />
                  <p className="text-slate-600">{t("erasureHelp")}</p>
                  <textarea name="reason" rows={2} placeholder={t("erasureReason")} aria-label={t("erasureReason")} className="input" />
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="sure" required /> {t("erasureSure")}
                  </label>
                  <button className="self-start rounded-lg bg-red-700 px-3 py-2 font-semibold text-white">{t("erasureRequest")}</button>
                </form>
              )}
            </details>
          </section>
        );
      })}

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("usageTitle")}</h2>
        <p className="text-sm text-slate-600">{t("usageText")}</p>
        <a href="/privacy/usage" className="btn-secondary self-start">
          {t("usageExport")}
        </a>
      </section>
    </div>
  );
}
