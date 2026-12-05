import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getContexts } from "@/lib/context";
import { resetCalendarLink, setPassword, updateName } from "@/app/actions";
import { siteUrl } from "@/lib/site";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { PushToggle } from "@/components/push-toggle";
import { DEFAULT_EMAIL, PREF_KINDS } from "@/lib/notification-text";
import { saveNotificationPrefs, sendTestNotification } from "./notification-actions";

export default async function MorePage({ searchParams }: PageProps<"/more">) {
  const { msg } = await searchParams;
  const t = await getTranslations("more");
  const tu = await getTranslations("usage");
  const tr = await getTranslations("roles");
  const tnav = await getTranslations("nav");
  const { supabase, user } = await requireUser();
  const contexts = await getContexts(supabase);
  const { data: profile } = await supabase.from("profile").select("full_name, email").eq("id", user!.id).single();
  const isAdmin = contexts.some((c) => c.role === "admin");
  const managedClubs = contexts.filter((c) => c.role === "club_manager" && c.scope_id);
  const statsClubs = [...new Map(contexts.filter((c) => c.scope_type === "club" && c.scope_id).map((c) => [c.scope_id!, c.scope_name.split(" · ")[0]])).entries()];
  const { data: regions } = await supabase.rpc("my_regions");
  const hasRegions = (regions?.length ?? 0) > 0;
  const { data: approver } = await supabase.rpc("is_club_manager_approver");
  const { data: calToken } = await supabase.rpc("my_calendar_token");
  const calUrl = calToken ? `${await siteUrl()}/cal/${calToken}.ics` : null;
  const [{ data: vapidKey }, { data: prefRows }] = await Promise.all([
    supabase.rpc("vapid_public_key"),
    supabase.from("notification_pref").select("kind, push, email"),
  ]);
  const prefs = new Map(((prefRows ?? []) as { kind: string; push: boolean; email: boolean }[]).map((p) => [p.kind, p]));
  const tn = await getTranslations("notifications");

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{t("title")}</h1>
      <Flash msg={msg} />

      {(isAdmin || managedClubs.length > 0 || hasRegions || approver) && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("management")}</h2>
          <ul className="flex flex-col gap-1">
            {isAdmin && (
              <li>
                <Link href="/admin" className="text-brand hover:underline">
                  {t("allClubs")}
                </Link>
              </li>
            )}
            {isAdmin && (
              <li>
                <Link href="/admin/usage" className="text-brand hover:underline">
                  {tu("title")}
                </Link>
              </li>
            )}
            {approver && (
              <li>
                <Link href="/club-requests" className="text-brand hover:underline">
                  {t("clubRequests")}
                </Link>
              </li>
            )}
            {hasRegions && (
              <li>
                <Link href="/regions" className="text-brand hover:underline">
                  {t("regions")}
                </Link>
              </li>
            )}
            {managedClubs.map((c) => (
              <li key={c.scope_id}>
                <Link href={`/clubs/${c.scope_id}`} className="text-brand hover:underline">
                  {t("manageClub", { club: c.scope_name })}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {contexts.some((c) => c.player_id) && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("myPlayers")}</h2>
          <ul className="flex flex-col gap-1">
            {[...new Map(contexts.filter((c) => c.player_id).map((c) => [c.player_id, c])).values()].map((c) => (
              <li key={c.player_id}>
                <Link href={`/players/${c.player_id}`} className="text-brand hover:underline">
                  {c.scope_name}
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">{t("myPlayersHelp")}</p>
        </section>
      )}

      <nav className="grid grid-cols-2 gap-3">
        <Link href="/guide" className="card flex flex-col gap-1">
          <span className="font-bold">📘 {t("guide")}</span>
          <span className="text-xs text-slate-500">{t("guideText")}</span>
        </Link>
        <Link href="/matches" className="card flex flex-col gap-1">
          <span className="font-bold">🏆 {t("matches")}</span>
          <span className="text-xs text-slate-500">{t("matchesText")}</span>
        </Link>
        {statsClubs.map(([clubId, name]) => (
          <Link key={clubId} href={`/clubs/${clubId}/stats`} className="card flex flex-col gap-1">
            <span className="font-bold">{t("clubStats")}</span>
            <span className="text-xs text-slate-500">{statsClubs.length > 1 ? name : t("clubStatsText")}</span>
          </Link>
        ))}
        <Link href="/chat" className="card flex flex-col gap-1">
          <span className="font-bold">💬 {tnav("chat")}</span>
        </Link>
        <Link href="/privacy" className="card flex flex-col gap-1">
          <span className="font-bold">🔒 {t("privacy")}</span>
          <span className="text-xs text-slate-500">{t("privacyText")}</span>
        </Link>
        <Link href="/club-request" className="card col-span-2 flex flex-col gap-1">
          <span className="font-bold">{t("clubRequest")}</span>
          <span className="text-xs text-slate-500">{t("clubRequestText")}</span>
        </Link>
      </nav>

      <section id="notifications" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("notifications")}</h2>
        <p className="text-sm text-slate-600">{t("notificationsHelp")}</p>
        <PushToggle
          vapidKey={(vapidKey as string | null) ?? null}
          labels={{
            on: t("pushOn"),
            off: t("pushOff"),
            turnOn: t("pushTurnOn"),
            turnOff: t("pushTurnOff"),
            unsupported: t("pushUnsupported"),
            ios: t("pushIos"),
            denied: t("pushDenied"),
            failed: t("pushFailed"),
          }}
        />
        <form action={saveNotificationPrefs} className="flex flex-col gap-2">
          <table className="text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1 font-normal">{t("notifyKind")}</th>
                <th className="w-16 py-1 text-center font-normal">{t("notifyPush")}</th>
                <th className="w-16 py-1 text-center font-normal">{t("notifyEmail")}</th>
              </tr>
            </thead>
            <tbody>
              {PREF_KINDS.map((kind) => {
                const p = prefs.get(kind);
                return (
                  <tr key={kind} className="border-t border-slate-100">
                    <td className="py-1.5">{tn(`kindLabel.${kind}`)}</td>
                    <td className="text-center">
                      <input type="checkbox" name={`push_${kind}`} defaultChecked={p ? p.push : true} aria-label={`${tn(`kindLabel.${kind}`)}: ${t("notifyPush")}`} className="h-5 w-5" />
                    </td>
                    <td className="text-center">
                      <input type="checkbox" name={`email_${kind}`} defaultChecked={p ? p.email : DEFAULT_EMAIL.has(kind)} aria-label={`${tn(`kindLabel.${kind}`)}: ${t("notifyEmail")}`} className="h-5 w-5" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="btn-secondary self-start">{t("save")}</button>
        </form>
        <form action={sendTestNotification}>
          <button className="text-sm text-brand hover:underline">{t("notifyTest")}</button>
        </form>
      </section>

      {calUrl && (
        <section id="calendar" className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("calendar")}</h2>
          <p className="text-sm text-slate-600">{t("calendarHelp")}</p>
          <input readOnly value={calUrl} aria-label={t("calendar")} className="input font-mono text-xs" />
          <a href={calUrl.replace(/^https?:/, "webcal:")} className="btn-primary self-start">
            {t("calendarSubscribe")}
          </a>
          <ol className="list-decimal pl-5 text-xs text-slate-600">
            <li>{t("calendarStepPhone")}</li>
            <li>{t("calendarStepGoogle")}</li>
            <li>{t("calendarStepOutlook")}</li>
          </ol>
          <form action={resetCalendarLink}>
            <button className="text-xs text-red-700 hover:underline">{t("calendarReset")}</button>
          </form>
        </section>
      )}

      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("account")}</h2>
        <p className="text-sm text-slate-600">{profile?.email}</p>
        <form action={updateName} className="flex gap-2">
          <input name="full_name" defaultValue={profile?.full_name ?? ""} className="input flex-1" aria-label={t("name")} />
          <button className="btn-secondary">{t("save")}</button>
        </form>
      </section>

      <section id="password" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("password")}</h2>
        <p className="text-sm text-slate-600">{t("passwordHelp")}</p>
        <form action={setPassword} className="flex flex-col gap-2">
          <input type="email" name="username" autoComplete="username" defaultValue={profile?.email ?? ""} hidden readOnly />
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder={t("newPassword")}
            aria-label={t("newPassword")}
            className="input"
          />
          <input
            name="confirm"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder={t("repeatPassword")}
            aria-label={t("repeatPassword")}
            className="input"
          />
          <button className="btn-secondary self-start">{t("setPassword")}</button>
        </form>
      </section>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("language")}</h2>
        <LocalePicker />
      </section>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("profiles")}</h2>
        {contexts.length === 0 ? (
          <p className="text-sm text-slate-600">{t("noProfiles")}</p>
        ) : (
          <ul className="text-sm">
            {contexts.map((c) => (
              <li key={`${c.role}-${c.scope_id}-${c.player_id}`}>
                {tr(c.role)} · {c.scope_name}
              </li>
            ))}
          </ul>
        )}
      </section>

      <form action="/auth/signout" method="post">
        <button className="btn-secondary w-full">{t("signOut")}</button>
      </form>
    </div>
  );
}
