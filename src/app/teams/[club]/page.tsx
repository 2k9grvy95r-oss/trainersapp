import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { LocalePicker } from "@/components/locale-picker";
import { siteUrl } from "@/lib/site";
import { dayDate } from "@/lib/volunteer";

type Page = {
  club: string; city: string | null; intro: string | null;
  teams: { name: string; division: string | null; calendar: string }[];
  matches: { date: string; time: string | null; week: string | null; home: string | null; away: string | null; score: string | null; division: string | null }[];
  activities: { title: string; day: string; start: string | null; end: string | null; location: string | null }[];
};

// Public club page (switched on by the club): teams, interclub matches of the last 3 and next 6
// weeks, and public club activities. No player names: minors play too.
export default async function PublicTeamsPage({ params }: PageProps<"/teams/[club]">) {
  const { club } = await params;
  const t = await getTranslations("work");
  const format = await getFormatter();
  const supabase = await createClient();
  const { data } = /^[0-9a-f-]{36}$/.test(club) ? await supabase.rpc("public_club_page", { p_club: club }) : { data: null };
  const page = data as Page | null;
  const [{ data: newsData }, { data: linkData }] = page
    ? await Promise.all([supabase.rpc("public_club_news", { p_club: club }), supabase.rpc("public_club_links", { p_club: club })])
    : [{ data: null }, { data: null }];
  const news = (newsData ?? []) as { id: string; title: string; body: string; day: string; photos: { id: string; caption: string | null }[] }[];
  const links = linkData as { signup: string | null; camps: { title: string; starts_on: string; ends_on: string; token: string }[] } | null;
  const to = await getTranslations("open");
  const base = (await siteUrl()).replace(/^https?:/, "webcal:");
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short" });
  const hm = (x: string | null) => (x ? x.slice(0, 5) : "");

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 p-6">
      <div className="flex justify-end"><LocalePicker /></div>
      {!page ? (
        <p className="card text-sm text-slate-600">{t("publicClosed")}</p>
      ) : (
        <>
          <div>
            <h1 className="page-title">{page.club}</h1>
            {page.city && <p className="page-sub">{page.city}</p>}
            {page.intro && <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{page.intro}</p>}
          </div>
          {links && (links.signup || links.camps.length > 0) && (
            <section className="card flex flex-col gap-2 text-sm">
              {links.signup && <Link href={`/signup/${links.signup}`} className="btn-primary self-start">{to("joinUs")}</Link>}
              {links.camps.map((c) => (
                <Link key={c.token} href={`/camp/${c.token}`} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-100 pt-2 first:border-0 first:pt-0">
                  <span className="font-semibold text-brand">{c.title}</span>
                  <span className="text-xs text-slate-500">{day(c.starts_on)}{c.ends_on !== c.starts_on && ` – ${day(c.ends_on)}`} · {to("everybodyWelcome")}</span>
                </Link>
              ))}
            </section>
          )}
          {news.map((n) => (
            <article key={n.id} className="card flex flex-col gap-2 text-sm">
              <header>
                <h2 className="font-semibold">{n.title}</h2>
                <p className="text-xs text-slate-500">{day(n.day)}</p>
              </header>
              {n.body && <p className="whitespace-pre-line text-slate-700">{n.body}</p>}
              {n.photos.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {n.photos.map((p) => (
                    <figure key={p.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- opened through /photo, which checks the consent */}
                      <img src={`/photo/${p.id}`} alt={p.caption ?? n.title} loading="lazy" className="w-full rounded-lg object-contain" />
                      {p.caption && <figcaption className="text-xs text-slate-600">{p.caption}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
            </article>
          ))}
          {page.teams.length > 0 && (
            <section className="card flex flex-col gap-1 text-sm">
              <h2 className="font-semibold">{t("teams")}</h2>
              {page.teams.map((x) => (
                <div key={x.calendar} className="flex flex-wrap justify-between gap-x-2">
                  <span>{x.name} <span className="text-slate-500">{x.division}</span></span>
                  <a href={`${base}/cal/team/${x.calendar}.ics`} className="text-brand hover:underline">{t("teamCalendar")}</a>
                </div>
              ))}
            </section>
          )}
          <section className="card flex flex-col gap-1 text-sm">
            <h2 className="font-semibold">{t("matches")}</h2>
            {!page.matches.length && <p className="text-slate-500">{t("noMatches")}</p>}
            {page.matches.map((m, i) => (
              <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-100 pt-1">
                <span className="text-xs text-slate-500">{day(m.date)} {hm(m.time)}</span>
                <span className="flex-1">{m.home} – {m.away}</span>
                <span className="font-semibold">{m.score ?? ""}</span>
              </div>
            ))}
          </section>
          {page.activities.length > 0 && (
            <section className="card flex flex-col gap-1 text-sm">
              <h2 className="font-semibold">{t("activities")}</h2>
              {page.activities.map((a, i) => (
                <div key={i}>
                  <span className="text-xs text-slate-500">{day(a.day)} {hm(a.start)}{a.end && `–${hm(a.end)}`}</span> {a.title}
                  {a.location && <span className="text-xs text-slate-500"> · {a.location}</span>}
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}
