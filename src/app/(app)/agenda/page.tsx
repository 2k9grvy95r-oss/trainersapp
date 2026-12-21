import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext } from "@/lib/context";
import { MyTournaments } from "@/components/my-tournaments";
import { AvailabilityCard } from "@/components/availability-card";

// Today's date in Belgium (the server runs in UTC).
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

type TrainingRow = { id: string; date: string; start_time: string | null; status: string; training_group: { name: string } | null };
type EventRow = { id: string; name: string; date: string; kind: string };

// Agenda of a player (or a parent for their child): the coming trainings and matches,
// with "Kan je spelen?" for interclub on top.
export default async function AgendaPage() {
  const t = await getTranslations("agenda");
  const tm = await getTranslations("matches");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user!.id);
  const playerId = current?.player_id ?? null;
  const day = today();

  let trainings: TrainingRow[] = [];
  if (playerId) {
    const { data: members } = await supabase.from("group_member").select("group_id").eq("player_id", playerId);
    const ids = ((members ?? []) as { group_id: string }[]).map((m) => m.group_id);
    if (ids.length) {
      const { data } = await supabase.from("training").select("id, date, start_time, status, training_group(name)")
        .in("group_id", ids).gte("date", day).in("status", ["planned", "given", "cancelled"])
        .order("date").order("start_time").limit(12);
      trainings = (data ?? []) as unknown as TrainingRow[];
    }
  }
  const { data: ev } = await supabase.rpc("my_events");
  const events = ((ev ?? []) as EventRow[]).filter((e) => e.date >= day).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);

  const date = (v: string) => format.dateTime(new Date(`${v}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{t("title")}</h1>
      {playerId && <MyTournaments supabase={supabase} all />}
      {playerId && <AvailabilityCard supabase={supabase} playerId={playerId} />}

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("trainings")}</h2>
        {trainings.length ? (
          <ul className="flex flex-col gap-2">
            {trainings.map((r) => (
              <li key={r.id} className={`card flex items-center justify-between gap-2 py-2.5 ${r.status === "cancelled" ? "opacity-60" : ""}`}>
                <span className="font-semibold">
                  {date(r.date)}
                  {r.start_time ? ` · ${r.start_time.slice(0, 5)}` : ""}
                </span>
                <span className="truncate text-sm text-slate-500">
                  {r.status === "cancelled" ? t("cancelled") : r.training_group?.name}
                </span>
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

      <p className="text-xs text-slate-500">
        {t("calendarHint")}{" "}
        <Link href="/me?tab=calendar" className="text-brand hover:underline">
          {t("calendarLink")}
        </Link>
      </p>
    </div>
  );
}
