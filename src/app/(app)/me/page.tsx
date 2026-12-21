import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getContexts, hasTask } from "@/lib/context";
import { ROLE_TASKS } from "@/lib/hats";
import { resetCalendarLink, setPassword, updateName } from "@/app/actions";
import { siteUrl } from "@/lib/site";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { PushToggle } from "@/components/push-toggle";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { DEFAULT_EMAIL, PREF_KINDS } from "@/lib/notification-text";
import { saveNotificationPrefs, sendTestNotification } from "./notification-actions";

const TABS = ["profiles", "notifications", "calendar", "account"] as const;
const LOCALE_NAMES: Record<string, string> = { nl: "Nederlands", fr: "Français", en: "English" };

// "Ik": account and settings, opened with the initials at the top right. Tiles open one part at a time.
export default async function MePage({ searchParams }: PageProps<"/me">) {
  const sp = await searchParams;
  const msg = sp.msg;
  const tab = await pickTab(sp, "/me", TABS);
  const t = await getTranslations("more");
  const tm = await getTranslations("me");
  const tu = await getTranslations("usage");
  const tr = await getTranslations("roles");
  const th = await getTranslations("hats");
  const tf = await getTranslations("clubFunctions");
  const { supabase, user } = await requireUser();
  const contexts = await getContexts(supabase);
  const { data: profile } = await supabase.from("profile").select("full_name, email, locale").eq("id", user!.id).single();
  const isAdmin = contexts.some((c) => c.hat === "admin");
  const managedClubs = contexts.filter((c) => c.scope_id && hasTask(c, ["club_manager"]));
  const { data: regions } = await supabase.rpc("my_regions");
  const hasRegions = (regions?.length ?? 0) > 0;
  const { data: approver } = await supabase.rpc("is_club_manager_approver");
  const back = <TabBack href="/me" label={tm("title")} tab={tab} />;

  if (tab === "notifications") {
    const [{ data: vapidKey }, { data: prefRows }] = await Promise.all([
      supabase.rpc("vapid_public_key"),
      supabase.from("notification_pref").select("kind, push, email"),
    ]);
    const prefs = new Map(((prefRows ?? []) as { kind: string; push: boolean; email: boolean }[]).map((p) => [p.kind, p]));
    const tn = await getTranslations("notifications");
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Flash msg={msg} />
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

      </div>
    );
  }

  if (tab === "calendar") {
    const { data: calToken } = await supabase.rpc("my_calendar_token");
    const calUrl = calToken ? `${await siteUrl()}/cal/${calToken}.ics` : null;
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Flash msg={msg} />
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

      </div>
    );
  }

  if (tab === "account") {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Flash msg={msg} />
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
          <h2 className="font-semibold">{t("language")}</h2>
          <LocalePicker />
        </section>
      </div>
    );
  }

  if (tab === "profiles") {
    return (
      <div className="flex flex-col gap-4">
        {back}
      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("profiles")}</h2>
        {contexts.length === 0 ? (
          <p className="text-sm text-slate-600">{t("noProfiles")}</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {contexts.map((c) => (
              <li key={`${c.role}-${c.scope_id}-${c.player_id}`}>
                <span className="font-semibold">{th(c.hat)}</span> · {c.scope_name}
                {!["player", "parent", "admin"].includes(c.role) && (
                  <span className="block text-xs text-slate-500">{c.tasks.map((x) => (ROLE_TASKS.has(x) ? tr(x) : tf(x))).join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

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

      </div>
    );
  }

  const manage = isAdmin || managedClubs.length > 0 || hasRegions || approver;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{profile?.full_name || tm("title")}</h1>
        <p className="page-sub">{profile?.email}</p>
      </div>
      <Flash msg={msg} />
      <Tiles
        items={[
          { href: "/me?tab=profiles", title: t("profiles"), sub: tm("profilesSub", { count: contexts.length }), icon: "user", tone: "violet" },
          { href: "/me?tab=notifications", title: t("notifications"), sub: tm("notificationsSub"), icon: "bell", tone: "amber" },
          { href: "/me?tab=calendar", title: t("calendar"), sub: tm("calendarSub"), icon: "trainings", tone: "teal" },
          { href: "/me?tab=account", title: tm("account"), sub: LOCALE_NAMES[profile?.locale ?? "nl"] ?? null, icon: "lock", tone: "slate" },
          { href: "/privacy", title: t("privacy"), sub: tm("privacySub"), icon: "shield", tone: "rose" },
          { href: "/guide", title: t("guide"), sub: tm("guideSub"), icon: "book", tone: "blue" },
          { href: "/club-request", title: t("clubRequest"), sub: tm("clubRequestSub"), icon: "club", tone: "slate" },
        ]}
      />
      {manage && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("management")}</h2>
          <Tiles
            items={[
              isAdmin && { href: "/admin", title: tm("admin"), icon: "gear", tone: "slate" },
              isAdmin && { href: "/admin/usage", title: tu("title"), icon: "eye", tone: "violet" },
              approver && { href: "/club-requests", title: t("clubRequests"), icon: "groups", tone: "amber" },
              hasRegions && { href: "/regions", title: t("regions"), icon: "map", tone: "teal" },
              ...managedClubs.map((c) => ({ href: `/clubs/${c.scope_id}`, title: c.scope_name, sub: tr("club_manager"), icon: "club" as const, tone: "teal" as const })),
            ]}
          />
        </section>
      )}
      <form action="/auth/signout" method="post">
        <button className="btn-secondary w-full">{t("signOut")}</button>
      </form>
    </div>
  );
}
