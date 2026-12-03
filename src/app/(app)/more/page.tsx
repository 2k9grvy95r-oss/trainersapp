import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getContexts } from "@/lib/context";
import { resetCalendarLink, setPassword, updateName } from "@/app/actions";
import { siteUrl } from "@/lib/site";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";

export default async function MorePage({ searchParams }: PageProps<"/more">) {
  const { msg } = await searchParams;
  const t = await getTranslations("more");
  const tr = await getTranslations("roles");
  const { supabase, user } = await requireUser();
  const contexts = await getContexts(supabase);
  const { data: profile } = await supabase.from("profile").select("full_name, email").eq("id", user!.id).single();
  const isAdmin = contexts.some((c) => c.role === "admin");
  const managedClubs = contexts.filter((c) => c.role === "club_manager" && c.scope_id);
  const { data: regions } = await supabase.rpc("my_regions");
  const hasRegions = (regions?.length ?? 0) > 0;
  const { data: calToken } = await supabase.rpc("my_calendar_token");
  const calUrl = calToken ? `${await siteUrl()}/cal/${calToken}.ics` : null;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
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

      {(isAdmin || managedClubs.length > 0 || hasRegions) && (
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

      <Link href="/guide" className="card block hover:border-brand">
        <h2 className="font-semibold">📘 {t("guide")}</h2>
        <p className="text-sm text-slate-600">{t("guideText")}</p>
      </Link>

      <Link href="/matches" className="card block hover:border-brand">
        <h2 className="font-semibold">{t("matches")}</h2>
        <p className="text-sm text-slate-600">{t("matchesText")}</p>
      </Link>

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

      <Link href="/privacy" className="card block hover:border-brand">
        <h2 className="font-semibold">{t("privacy")}</h2>
        <p className="text-sm text-slate-600">{t("privacyText")}</p>
      </Link>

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
