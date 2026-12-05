import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { readPeriod } from "@/lib/period";
import { PeriodForm } from "@/components/period-form";

type Overview = {
  period: { from: string; to: string };
  totals: { users: number; logins: number; views: number };
  days: { day: string; users: number; logins: number }[];
  screens: { screen: string; views: number; users: number }[];
  users: {
    id: string;
    name: string | null;
    email: string | null;
    last_login: string | null;
    logins: number;
    last_seen: string | null;
    days: number;
    views: number;
    roles: string | null;
    scopes: string | null;
  }[];
  visits: { day: string; screen: string; views: number; first_at: string; last_at: string }[] | null;
  login_list: { at: string; method: string }[] | null;
};

const ROLES = [
  "admin", "national_technical_director", "technical_director", "provincial_manager", "provincial_trainer",
  "club_manager", "head_trainer", "trainer", "coach", "sparring", "player", "parent",
];
const PAGE = 50;
const UUID = /^[0-9a-f-]{36}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

// Admin only: who logs in when, which screens are opened, active users per day.
export default async function UsagePage({ searchParams }: PageProps<"/admin/usage">) {
  const sp = await searchParams;
  const period = readPeriod({ ...sp, p: sp.p ?? "month" });
  const role = ROLES.includes(one(sp.role)) ? one(sp.role) : "";
  const club = UUID.test(one(sp.club)) ? one(sp.club) : "";
  const user = UUID.test(one(sp.user)) ? one(sp.user) : "";
  const q = one(sp.q).trim().slice(0, 80);
  const shown = Math.min(1000, Math.max(PAGE, Number(one(sp.n)) || PAGE));

  const t = await getTranslations("usage");
  const ta = await getTranslations("admin");
  const tr = await getTranslations("roles");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const [{ data, error }, { data: clubs }] = await Promise.all([
    supabase.rpc("usage_overview", {
      p_from: period.from,
      p_to: period.to,
      p_role: role || null,
      p_club: club || null,
      p_user: user || null,
      p_q: q || null,
      p_limit: shown,
      p_offset: 0,
    }),
    supabase.from("club").select("id, name").eq("active", true).order("name"),
  ]);
  if (error || !data) throw new Error(error?.message ?? "usage_overview");
  const r = data as Overview;

  const dateTime = (d: string | null) => (d ? format.dateTime(new Date(d), { dateStyle: "short", timeStyle: "short" }) : t("never"));
  const time = (d: string) => format.dateTime(new Date(d), { timeStyle: "short" });
  const screenName = (s: string) => {
    const key = s === "/" ? "home" : s.slice(1).replace(/\[id\]/g, "id").replace(/\//g, "_");
    return t.has(`screen.${key}`) ? t(`screen.${key}`) : s;
  };
  const roleNames = (roles: string | null) =>
    (roles ?? "")
      .split(", ")
      .filter(Boolean)
      .map((x) => (tr.has(x) ? tr(x) : x))
      .join(", ");
  const filters: Record<string, string> = { p: period.key, from: period.from, to: period.to };
  if (role) filters.role = role;
  if (club) filters.club = club;
  if (q) filters.q = q;
  const link = (extra: Record<string, string>) => `/admin/usage?${new URLSearchParams({ ...filters, ...extra })}`;
  const maxDay = Math.max(1, ...r.days.map((d) => d.users));
  const maxScreen = Math.max(1, ...r.screens.map((s) => s.views));
  const selected = user ? r.users.find((u) => u.id === user) : null;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className="text-sm text-brand hover:underline">
          ← {ta("title")}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-xs text-slate-500">🔒 {t("privacyNote")}</p>
      </div>

      <PeriodForm period={period} hidden={{ ...(role ? { role } : {}), ...(club ? { club } : {}), ...(q ? { q } : {}), ...(user ? { user } : {}) }} />

      <form method="get" className="card flex flex-wrap items-end gap-2">
        <input type="hidden" name="p" value={period.key} />
        <input type="hidden" name="from" value={period.from} />
        <input type="hidden" name="to" value={period.to} />
        <label className="flex flex-col text-xs text-slate-600">
          {t("search")}
          <input name="q" defaultValue={q} className="input" />
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {t("role")}
          <select name="role" defaultValue={role} className="input">
            <option value="">{t("allRoles")}</option>
            {ROLES.map((x) => (
              <option key={x} value={x}>
                {tr(x)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          {t("club")}
          <select name="club" defaultValue={club} className="input max-w-56">
            <option value="">{t("allClubs")}</option>
            {(clubs ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn-secondary">{t("filter")}</button>
        {(role || club || q || user) && (
          <Link href={`/admin/usage?${new URLSearchParams({ p: period.key, from: period.from, to: period.to })}`} className="text-sm text-brand hover:underline">
            {t("reset")}
          </Link>
        )}
      </form>

      <section className="grid grid-cols-3 gap-2">
        {([
          [t("users"), r.totals.users],
          [t("logins"), r.totals.logins],
          [t("views"), r.totals.views],
        ] as const).map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{format.number(value)}</span>
          </div>
        ))}
      </section>

      {selected && (
        <section className="card flex flex-col gap-3">
          <div>
            <Link href={link({})} className="text-sm text-brand hover:underline">
              ← {t("back")}
            </Link>
            <h2 className="text-lg font-semibold">{selected.name}</h2>
            <p className="text-xs text-slate-500">
              {selected.email} · {roleNames(selected.roles)}
              {selected.scopes ? ` · ${selected.scopes}` : ""}
            </p>
          </div>
          <div>
            <h3 className="font-semibold">{t("loginList")}</h3>
            {!r.login_list?.length ? (
              <p className="text-sm text-slate-600">{t("none")}</p>
            ) : (
              <ul className="text-sm">
                {r.login_list.map((l) => (
                  <li key={l.at}>
                    {dateTime(l.at)} <span className="text-slate-500">{t(`method_${l.method === "link" ? "link" : "password"}`)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="font-semibold">{t("visits")}</h3>
            {!r.visits?.length ? (
              <p className="text-sm text-slate-600">{t("none")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-100 text-sm">
                {r.visits.map((v) => (
                  <li key={`${v.day}-${v.screen}`} className="flex justify-between gap-2 py-1">
                    <span>
                      <span className="text-slate-500">{format.dateTime(new Date(v.day), { dateStyle: "short" })}</span> {screenName(v.screen)}
                    </span>
                    <span className="shrink-0 text-slate-500">
                      {t("visitLine", { views: v.views, first: time(v.first_at), last: time(v.last_at) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("perDay")}</h2>
        {!r.totals.users ? (
          <p className="text-sm text-slate-600">{t("none")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {[...r.days].reverse().map((d) => (
              <li key={d.day} className="grid grid-cols-[5.5rem_1fr_9rem] items-center gap-2">
                <span>{format.dateTime(new Date(d.day), { weekday: "short", day: "numeric", month: "short" })}</span>
                <span className="h-2 rounded-full bg-slate-100">
                  <span className="block h-2 rounded-full bg-brand" style={{ width: `${(100 * d.users) / maxDay}%` }} />
                </span>
                <span className="text-right text-xs text-slate-600">{t("dayLine", { users: d.users, logins: d.logins })}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("topScreens")}</h2>
        {!r.screens.length ? (
          <p className="text-sm text-slate-600">{t("none")}</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {r.screens.map((s) => (
              <li key={s.screen} className="flex flex-col gap-0.5">
                <span className="flex justify-between gap-2">
                  <span title={s.screen}>{screenName(s.screen)}</span>
                  <span className="shrink-0 text-xs text-slate-600">{t("screenLine", { views: s.views, users: s.users })}</span>
                </span>
                <span className="h-1.5 rounded-full bg-slate-100">
                  <span className="block h-1.5 rounded-full bg-brand" style={{ width: `${(100 * s.views) / maxScreen}%` }} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("lastLogins")}</h2>
        <p className="text-xs text-slate-500">{t("stayLoggedIn")}</p>
        {!r.users.length ? (
          <p className="text-sm text-slate-600">{t("none")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {r.users.map((u) => (
              <li key={u.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link href={link({ user: u.id })} className="font-medium text-brand hover:underline">
                    {u.name ?? u.email}
                  </Link>
                  <p className="truncate text-xs text-slate-500">
                    {roleNames(u.roles) || "–"}
                    {u.scopes ? ` · ${u.scopes}` : ""}
                  </p>
                  <p className="text-xs text-slate-500">{t("userLine", { logins: u.logins, days: u.days, views: u.views })}</p>
                </div>
                <div className="text-right text-xs text-slate-600">
                  <div>
                    {t("lastLogin")}: {dateTime(u.last_login)}
                  </div>
                  <div>
                    {t("lastSeen")}: {dateTime(u.last_seen)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {r.users.length >= shown && r.totals.users > shown && (
          <Link href={link({ n: String(shown + PAGE) })} className="btn-secondary self-start">
            {t("more")}
          </Link>
        )}
      </section>
    </div>
  );
}
