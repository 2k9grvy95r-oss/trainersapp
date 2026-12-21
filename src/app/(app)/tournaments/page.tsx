import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { listTabtTournaments, type TabtListItem } from "@/lib/tournament/tabt.ts";
import { TournamentFlash, WIDE } from "./flash";
import { createTournament } from "./actions";

// Tournament program: the tournaments of the clubs where you are club manager or tournament leader.
export default async function TournamentsPage({ searchParams }: PageProps<"/tournaments">) {
  const sp = await searchParams;
  const t = await getTranslations("tournaments");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const [{ data: roles }, { data: tournaments }] = await Promise.all([
    supabase
      .from("role_assignment")
      .select("club_id, club(name)")
      .eq("user_id", user.id)
      .in("role", ["club_manager", "tournament_leader"])
      .not("club_id", "is", null),
    supabase.from("tournament").select("id, name, date_from, venue, club(name)").order("date_from", { ascending: false }),
  ]);
  const clubs = [...new Map((roles ?? []).map((r) => [r.club_id as string, (r.club as unknown as { name: string } | null)?.name ?? ""])).entries()];

  // Tournaments on the VTTL site, from a week ago on. If VTTL does not answer, a tournament can still be made by hand.
  let vttl: TabtListItem[] = [];
  let vttlDown = false;
  if (clubs.length) {
    try {
      const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
      vttl = (await listTabtTournaments()).filter((x) => !x.date_from || x.date_from >= since)
        .sort((a, b) => (a.date_from ?? "").localeCompare(b.date_from ?? ""));
    } catch {
      vttlDown = true;
    }
  }
  const date = (d: string | null) => (d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "medium" }) : "");

  return (
    <div className={`${WIDE} flex flex-col gap-4`}>
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <TournamentFlash sp={sp} />
      <div className="grid items-start gap-4 lg:grid-cols-2">

      <section className="card flex flex-col gap-2">
        <h2>{t("list")}</h2>
        {tournaments?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100">
            {tournaments.map((x) => (
              <li key={x.id}>
                <Link href={`/tournaments/${x.id}`} className="flex flex-wrap justify-between gap-2 py-2 hover:text-brand">
                  <span className="font-medium">{x.name}</span>
                  <span className="text-sm text-slate-500">
                    {[date(x.date_from), x.venue, (x.club as unknown as { name: string } | null)?.name].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("none")}</p>
        )}
      </section>

      {clubs.length > 0 ? (
        <section className="card flex flex-col gap-3">
          <h2>{t("new")}</h2>
          <form action={createTournament} className="flex flex-col gap-2">
            {clubs.length > 1 ? (
              <label className="flex flex-col gap-1 text-sm">
                {t("club")}
                <select name="club_id" className="input" required>
                  {clubs.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="club_id" value={clubs[0][0]} />
            )}
            <label className="flex flex-col gap-1 text-sm">
              {t("fromVttl")}
              <select name="tabt_id" className="input" defaultValue="">
                <option value="">{t("notOnVttl")}</option>
                {vttl.map((x) => (
                  <option key={x.tabt_id} value={x.tabt_id}>
                    {[date(x.date_from), x.name, x.venue].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </label>
            {vttlDown && <p className="text-xs text-amber-700">{t("vttlDown")}</p>}
            <p className="text-xs text-slate-500">{t("byHandHelp")}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <input name="name" placeholder={t("name")} aria-label={t("name")} className="input" />
              <input name="date_from" type="date" aria-label={t("date")} className="input" />
              <input name="venue" placeholder={t("venue")} aria-label={t("venue")} className="input" />
            </div>
            <button className="btn-primary self-start">{t("create")}</button>
          </form>
        </section>
      ) : (
        <p className="text-sm text-slate-600">{t("noRole")}</p>
      )}
      </div>
    </div>
  );
}
