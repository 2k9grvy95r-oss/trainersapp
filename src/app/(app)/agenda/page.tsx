import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { RsvpButtons } from "@/components/training-rsvp";
import { SelfRatingCard } from "@/components/self-rating";
import { getCurrentContext } from "@/lib/context";
import { MyTournaments } from "@/components/my-tournaments";
import { MyRankings, OpenTournaments } from "@/components/open-tournaments";
import { AvailabilityCard } from "@/components/availability-card";

// Today's date in Belgium (the server runs in UTC).
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

type TrainingRow = { id: string; date: string; start_time: string | null; status: string; training_group: { name: string } | null };
type ClubRow = { ref_id: string; club_id: string; kind: "activity" | "playtime"; title: string; location: string | null; day: string; start_time: string | null };
type EventRow = { id: string; name: string; date: string; kind: string };

// Agenda of a player (or a parent for their child): the coming trainings, matches and
// club activities (with the free-play moments one signed up for),
// with "Kan je spelen?" for interclub on top.
export default async function AgendaPage({ searchParams }: PageProps<"/agenda">) {
  const { msg } = await searchParams;
  const tt = await getTranslations("together");
  const t = await getTranslations("agenda");
  const tm = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const playerId = current?.player_id ?? null;
  const day = today();

  let trainings: TrainingRow[] = [];
  const answers = new Map<string, boolean>();
  if (playerId) {
    const { data: members } = await supabase.from("group_member").select("group_id").eq("player_id", playerId);
    const ids = ((members ?? []) as { group_id: string }[]).map((m) => m.group_id);
    if (ids.length) {
      const { data } = await supabase.from("training").select("id, date, start_time, status, training_group(name)")
        .in("group_id", ids).gte("date", day).in("status", ["planned", "given", "cancelled"])
        .order("date").order("start_time").limit(12);
      trainings = (data ?? []) as unknown as TrainingRow[];
    }
    if (trainings.length) {
      const { data } = await supabase.from("training_rsvp").select("training_id, coming").eq("player_id", playerId).in("training_id", trainings.map((r) => r.id));
      for (const r of data ?? []) answers.set(r.training_id as string, r.coming as boolean);
    }
  }
  const [{ data: ev }, { data: cl }] = await Promise.all([
    supabase.rpc("my_events"),
    playerId ? supabase.rpc("player_club_agenda", { p_player: playerId }) : { data: [] },
  ]);
  const clubDays = ((cl ?? []) as ClubRow[]).slice(0, 8);
  const events = ((ev ?? []) as EventRow[]).filter((e) => e.date >= day).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);

  const date = (v: string) => format.dateTime(new Date(`${v}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{t("title")}</h1>
      <Flash msg={msg} />
      {playerId && <MyTournaments supabase={supabase} all />}
      {playerId && <OpenTournaments supabase={supabase} playerId={playerId} back="/agenda" />}
      {playerId && <MyRankings supabase={supabase} playerId={playerId} />}
      {playerId && <AvailabilityCard supabase={supabase} playerId={playerId} />}

      {playerId && <SelfRatingCard supabase={supabase} playerId={playerId} />}

      <section id="trainings" className="flex flex-col gap-2">
        <h2 className="section-title">{t("trainings")}</h2>
        {trainings.length ? (
          <ul className="flex flex-col gap-2">
            {trainings.map((r) => (
              <li key={r.id} className={`card flex flex-col gap-2 py-2.5 ${r.status === "cancelled" ? "opacity-60" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {date(r.date)}
                  {r.start_time ? ` · ${r.start_time.slice(0, 5)}` : ""}
                </span>
                <span className="truncate text-sm text-slate-500">
                  {r.status === "cancelled" ? t("cancelled") : r.training_group?.name}
                </span>
                </div>
                {r.status === "planned" && playerId && (
                  <div className="flex items-center gap-3">
                    <RsvpButtons trainingId={r.id} playerId={playerId} coming={answers.get(r.id) ?? null} />
                    <Link href={`/rides/training/${r.id}`} className="shrink-0 text-sm text-brand hover:underline">🚗 {tt("ridesShort")}</Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noTrainings")}</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("matches")}</h2>
        {events.length ? (
          <ul className="flex flex-col gap-2">
            {events.map((e) => (
              <li key={e.id}>
                <Link href={`/matches/${e.id}`} className="card flex items-center justify-between gap-2 py-2.5">
                  <span className="font-semibold">{date(e.date)}</span>
                  <span className="truncate text-sm text-slate-500">
                    {e.name} · {tm(`kind.${e.kind}`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noMatches")}</p>
        )}
      </section>

      {playerId && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{t("clubActivities")}</h2>
          {clubDays.length ? (
            <ul className="flex flex-col gap-2">
              {clubDays.map((c) => (
                <li key={`${c.ref_id}-${c.day}`}>
                  <Link href={`/club/${c.club_id}/${c.kind === "activity" ? "activities" : "playtimes"}`} className="card flex items-center justify-between gap-2 py-2.5">
                    <span className="shrink-0 font-semibold">
                      {date(c.day)}
                      {c.start_time ? ` · ${c.start_time.slice(0, 5)}` : ""}
                    </span>
                    <span className="truncate text-sm text-slate-500">
                      {c.title}{c.kind === "playtime" ? ` · ${t("playtime")}` : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("noClubActivities")}</p>
          )}
        </section>
      )}

      <p className="text-xs text-slate-500">
        {t("calendarHint")}{" "}
        <Link href="/me?tab=calendar" className="text-brand hover:underline">
          {t("calendarLink")}
        </Link>
      </p>
    </div>
  );
}
