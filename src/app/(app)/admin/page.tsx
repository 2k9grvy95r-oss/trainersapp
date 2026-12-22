import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { createClub } from "../clubs/actions";
import { clearTabtCredentials, createSeason, saveSmtpSettings, saveTabtCredentials, setCurrentSeason } from "./actions";

type Province = { id: string; name: string; wing: { code: string } | null };
type Club = { id: string; name: string; city: string | null; tabt_code: string | null; province_id: string; active: boolean };

const PAGE_SIZE = 50;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  const msg = sp.msg;
  const q = one(sp.q).trim();
  const wing = one(sp.wing);
  const provinceFilter = one(sp.province);
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const tab = q || wing || provinceFilter || one(sp.page)
    ? "clubs"
    : await pickTab(sp, "/admin", ["clubs", "newClub", "tabt", "mail", "seasons", "errors"]);
  const t = await getTranslations("admin");
  const tu = await getTranslations("usage");
  const trl = await getTranslations("rules");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) notFound();

  const { data: errors } = await supabase.from("app_error").select("id, day, source, message, path, count, last_at")
    .order("last_at", { ascending: false }).limit(30);
  const { data: seasons } = await supabase.from("season").select("id, name, starts_on, ends_on, is_current").order("starts_on", { ascending: false });
  const [{ data: provinces }, { data: clubs, count }, { data: settings }] = await Promise.all([
    supabase.from("province").select("id, name, wing(code)").order("name"),
    (() => {
      let query = supabase
        .from("club")
        .select("id, name, city, tabt_code, province_id, active, province!inner(code, wing!inner(code))", { count: "exact" })
        .order("name")
        .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
      if (wing === "VTTL" || wing === "AFTT") query = query.eq("province.wing.code", wing);
      if (provinceFilter) query = query.eq("province_id", provinceFilter);
      if (q) {
        const safe = q.replace(/[,()%*\\]/g, " ");
        query = query.or(`name.ilike.%${safe}%,tabt_code.ilike.%${safe}%,city.ilike.%${safe}%`);
      }
      return query;
    })(),
    supabase.from("app_setting").select("key, value").in("key", ["tabt_account", "tabt_password_set_at", "smtp_host", "smtp_port", "smtp_user", "smtp_from", "smtp_password_set_at", "site_url"]),
  ]);
  const setting = (key: string) => settings?.find((s) => s.key === key)?.value ?? null;
  const tabtAccount = setting("tabt_account");
  const tabtPasswordSet = !!setting("tabt_password_set_at");
  const smtpPasswordSet = !!setting("smtp_password_set_at");
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const link = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (wing) params.set("wing", wing);
    if (provinceFilter) params.set("province", provinceFilter);
    params.set("page", String(p));
    params.set("tab", "clubs");
    return `/admin?${params}`;
  };
  const byProvince = new Map<string, Club[]>();
  for (const c of (clubs ?? []) as Club[]) {
    byProvince.set(c.province_id, [...(byProvince.get(c.province_id) ?? []), c]);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{tab === "clubs" ? t("title") : t("hubTitle")}</h1>
      {tab && <TabBack href="/admin" label={t("hubTitle")} tab={tab} />}
      <Flash msg={msg} />
      {!tab && (
        <Tiles
          items={[
            { href: "/admin?tab=clubs", title: t("clubsTile"), sub: t("clubsSub", { count: count ?? 0 }), icon: "club", tone: "teal" },
            { href: "/admin?tab=newClub", title: t("newClub"), icon: "plus", tone: "teal" },
            { href: "/club-requests", title: t("clubRequestsTile"), icon: "groups", tone: "amber" },
            { href: "/admin/usage", title: tu("admin"), icon: "eye", tone: "violet" },
            { href: "/admin/visibility", title: t("visibility"), icon: "eye", tone: "teal" },
            { href: "/admin/report", title: t("report"), icon: "chart", tone: "slate" },
            { href: "/admin/translations", title: t("translations"), icon: "globe", tone: "blue" },
            { href: "/admin/labels", title: t("labels"), icon: "tag", tone: "teal" },
            { href: "/admin/holidays", title: t("holidays"), icon: "trainings", tone: "amber" },
            { href: "/rules?edit=1", title: trl("title"), sub: trl("adminSub"), icon: "book", tone: "blue" },
            { href: "/admin?tab=seasons", title: t("seasons"), sub: seasons?.find((x) => x.is_current)?.name ?? null, icon: "sync", tone: "teal" },
            { href: "/admin?tab=tabt", title: t("tabt"), sub: tabtAccount ? t("tabtSet") : t("tabtNotSet"), icon: "sync", tone: "slate" },
            { href: "/admin?tab=mail", title: t("smtp"), sub: smtpPasswordSet ? t("smtpSet") : t("smtpNotSet"), icon: "mail", tone: "slate" },
            { href: "/admin?tab=errors", title: t("errors"), sub: (errors ?? []).length ? null : `✓ ${t("noErrors")}`, icon: "alert", tone: "rose", badge: (errors ?? []).length || null },
          ]}
        />
      )}

      {tab === "newClub" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("newClub")}</h2>
        <form action={createClub} className="grid gap-2 grid-cols-1 sm:grid-cols-2">
          <input name="name" required placeholder={t("clubName")} aria-label={t("clubName")} className="input" />
          <select name="province_id" required aria-label={t("province")} className="input" defaultValue="">
            <option value="" disabled>
              {t("province")}
            </option>
            {((provinces ?? []) as unknown as Province[]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.wing?.code} · {p.name}
              </option>
            ))}
          </select>
          <input name="city" placeholder={t("city")} aria-label={t("city")} className="input" />
          <input name="tabt_code" placeholder={t("tabtCode")} aria-label={t("tabtCode")} className="input" />
          <button className="btn-primary sm:col-span-2">{t("create")}</button>
        </form>
      </section>
      )}

      {tab === "tabt" && (
      <section className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("tabt")}</h2>
        <p className="text-sm text-slate-600">{t("tabtHelp")}</p>
        <p className="text-sm">
          {tabtAccount
            ? t("tabtStatus", { account: tabtAccount, password: tabtPasswordSet ? t("tabtPasswordSet") : t("tabtPasswordMissing") })
            : t("tabtNone")}
        </p>
        <form action={saveTabtCredentials} className="grid gap-2 grid-cols-1 sm:grid-cols-2">
          <input
            name="account"
            required
            defaultValue={tabtAccount ?? ""}
            autoComplete="off"
            placeholder={t("tabtAccount")}
            aria-label={t("tabtAccount")}
            className="input"
          />
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder={tabtPasswordSet ? t("tabtPasswordKeep") : t("tabtPassword")}
            aria-label={t("tabtPassword")}
            className="input"
          />
          <button className="btn-primary sm:col-span-2">{t("tabtSave")}</button>
        </form>
        {tabtAccount && (
          <form action={clearTabtCredentials}>
            <button className="text-sm text-red-700 hover:underline">{t("tabtClear")}</button>
          </form>
        )}
      </section>
      )}

      {tab === "mail" && (
      <section id="mail" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("smtp")}</h2>
        <p className="text-sm text-slate-600">{t("smtpHelp")}</p>
        <p className="text-sm">{setting("smtp_host") && smtpPasswordSet ? t("smtpReady", { from: setting("smtp_from") ?? setting("smtp_user") ?? "" }) : t("smtpNone")}</p>
        <form action={saveSmtpSettings} className="grid gap-2 grid-cols-1 sm:grid-cols-2">
          <input name="host" required defaultValue={setting("smtp_host") ?? ""} placeholder={t("smtpHost")} aria-label={t("smtpHost")} autoComplete="off" className="input" />
          <input name="port" type="number" required defaultValue={setting("smtp_port") ?? "465"} placeholder={t("smtpPort")} aria-label={t("smtpPort")} className="input" />
          <input name="user" required defaultValue={setting("smtp_user") ?? ""} placeholder={t("smtpUser")} aria-label={t("smtpUser")} autoComplete="off" className="input" />
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder={smtpPasswordSet ? t("tabtPasswordKeep") : t("smtpPassword")}
            aria-label={t("smtpPassword")}
            className="input"
          />
          <input name="from" type="email" defaultValue={setting("smtp_from") ?? ""} placeholder={t("smtpFrom")} aria-label={t("smtpFrom")} className="input" />
          <input name="site_url" type="url" defaultValue={setting("site_url") ?? ""} placeholder={t("smtpSite")} aria-label={t("smtpSite")} className="input" />
          <button className="btn-primary sm:col-span-2">{t("smtpSave")}</button>
        </form>
        <p className="text-xs text-slate-500">{t("smtpTest")}</p>
      </section>
      )}

      {tab === "seasons" && (
      <section id="seasons" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("seasons")}</h2>
        <p className="text-sm text-slate-600">{t("seasonsHelp")}</p>
        <ul className="flex flex-col divide-y divide-slate-100 text-sm">
          {(seasons ?? []).map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>
                <span className="font-medium">{s.name}</span> · {s.starts_on} – {s.ends_on}
              </span>
              {s.is_current ? (
                <span className="rounded-full bg-emerald-100 px-2 text-xs text-emerald-800">{t("seasonCurrent")}</span>
              ) : (
                <form action={setCurrentSeason}>
                  <input type="hidden" name="season_id" value={s.id} />
                  <button className="text-brand hover:underline">{t("seasonMakeCurrent")}</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        <form action={createSeason} className="grid gap-2 grid-cols-1 sm:grid-cols-4">
          <input name="name" required placeholder="2027-2028" aria-label={t("seasonName")} className="input" />
          <input name="starts_on" type="date" required aria-label={t("seasonStart")} className="input" />
          <input name="ends_on" type="date" required aria-label={t("seasonEnd")} className="input" />
          <button className="btn-secondary">{t("seasonAdd")}</button>
        </form>
      </section>
      )}

      {tab === "clubs" && (
      <section className="flex flex-col gap-3">
        <h2 className="section-title">{t("clubs", { count: count ?? 0 })}</h2>
        <form action="/admin" className="card grid gap-2 grid-cols-1 sm:grid-cols-4">
          <input type="hidden" name="tab" value="clubs" />
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder={t("search")}
            aria-label={t("search")}
            className="input sm:col-span-2"
          />
          <select name="wing" defaultValue={wing} aria-label={t("wing")} className="input">
            <option value="">{t("allWings")}</option>
            <option value="VTTL">VTTL</option>
            <option value="AFTT">AFTT</option>
          </select>
          <select name="province" defaultValue={provinceFilter} aria-label={t("province")} className="input">
            <option value="">{t("allProvinces")}</option>
            {((provinces ?? []) as unknown as Province[]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.wing?.code} · {p.name}
              </option>
            ))}
          </select>
          <button className="btn-primary sm:col-span-4">{t("filter")}</button>
        </form>
        {((provinces ?? []) as unknown as Province[])
          .filter((p) => byProvince.has(p.id))
          .map((p) => (
            <div key={p.id} className="card">
              <h3 className="mb-2 text-sm font-semibold text-slate-600">
                {p.wing?.code} · {p.name}
              </h3>
              <ul className="flex flex-col divide-y divide-slate-100">
                {byProvince.get(p.id)!.map((c) => (
                  <li key={c.id}>
                    <Link href={`/clubs/${c.id}`} className="flex justify-between gap-2 py-2 hover:text-brand">
                      <span>{c.name}</span>
                      <span className="text-sm text-slate-500">{[c.tabt_code, c.city].filter(Boolean).join(" · ")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        {pages > 1 && (
          <nav className="flex items-center justify-between text-sm">
            {page > 1 ? <Link className="btn-secondary" href={link(page - 1)}>{t("previous")}</Link> : <span />}
            <span>{t("page", { page, pages })}</span>
            {page < pages ? <Link className="btn-secondary" href={link(page + 1)}>{t("next")}</Link> : <span />}
          </nav>
        )}
        {!clubs?.length && <p className="card text-slate-600">{t("noClubs")}</p>}
      </section>
      )}

      {tab === "errors" && (
      <section id="errors" className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("errors")}</h2>
        <p className="text-xs text-slate-500">{t("errorsHelp")}</p>
        {!(errors ?? []).length ? (
          <p className="text-sm text-slate-600">✓ {t("noErrors")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-200 text-sm">
            {((errors ?? []) as { id: string; day: string; source: string; message: string; path: string | null; count: number }[]).map((e) => (
              <li key={e.id} className="py-1.5">
                <span className="font-mono text-xs text-slate-500">
                  {e.day} · {e.source} · {e.path ?? "/"} · ×{e.count}
                </span>
                <p className="break-words">{e.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
