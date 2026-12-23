import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { enrolTournament } from "@/app/(app)/competition-actions";
import { RuleLink } from "@/components/rule-link";

type Reason = "two" | "age" | "tooLow" | "tooHigh" | "ownFirst" | "full";
type Series = { id: string; name: string; start: string | null; open: boolean; handicap: boolean; count: number; mine: boolean; listed: boolean; reason: Reason | null };
type Row = { id: string; name: string; date: string | null; venue: string | null; until: string | null; closed?: boolean; note: string | null; rules: boolean; organiser: string | null; series: Series[] };

// Tournaments of the own club, province, wing or federation that take enrolments: per series in or out.
// After the last day to enrol the tournament stays, as closed.
export async function OpenTournaments({ supabase, playerId, back }: { supabase: SupabaseClient; playerId: string; back: string }) {
  const { data } = await supabase.rpc("tournament_signup_list", { p_player: playerId });
  const rows = ((data ?? []) as Row[]).filter((r) => r.series.length);
  if (!rows.length) return null;
  const t = await getTranslations("competitionExtra");
  const format = await getFormatter();
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { weekday: "short", day: "numeric", month: "long" });
  const start = (iso: string) => format.dateTime(new Date(iso), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section id="enrol" className="flex flex-col gap-2">
      <h2 className="section-title">{t("enrolTitle")}</h2>
      {rows.map((r) => (
        <div key={r.id} className="card flex flex-col gap-2">
          <div>
            <p className="font-bold">{r.name}</p>
            <p className="text-sm text-slate-500">{[r.date && day(r.date), r.venue, r.organiser].filter(Boolean).join(" · ")}</p>
            {r.until && <p className="text-sm font-semibold text-amber-800">{t(r.closed ? "enrolEnded" : "enrolUntil", { date: day(r.until) })}</p>}
          </div>
          {r.note && <p className="whitespace-pre-line text-sm">{r.note}</p>}
          {r.rules && !r.closed && <p className="text-xs text-slate-500">{t("rulesHelp")}</p>}
          <ul className="flex flex-col divide-y divide-slate-100">
            {r.series.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold">{s.name}</span>
                  <span className="text-slate-500">{[s.start && start(s.start), t("enrolled", { count: s.count }), s.handicap && t("handicap")].filter(Boolean).join(" · ")}</span>
                </span>
                {s.listed && !s.mine ? (
                  <span className="text-sm font-semibold text-emerald-700">{t("isListed")}</span>
                ) : !s.open ? (
                  <span className="text-sm text-slate-500">{s.mine ? t("isListed") : t("closed")}</span>
                ) : s.reason && !s.mine ? (
                  <span className="max-w-[50%] text-right text-xs text-slate-500">{t(`reason_${s.reason}`)} <RuleLink rule={s.reason === "full" ? "enrolRoom" : "enrolSeries"} /></span>
                ) : (
                  <form action={enrolTournament}>
                    <input type="hidden" name="series_id" value={s.id} />
                    <input type="hidden" name="player_id" value={playerId} />
                    <input type="hidden" name="on" value={s.mine ? "0" : "1"} />
                    <input type="hidden" name="back" value={back} />
                    <button className={s.mine ? "btn-secondary" : "btn-primary"} aria-label={`${s.mine ? t("leave") : t("enrol")}: ${s.name}`}>
                      {s.mine ? t("leave") : t("enrol")}
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

// Where the player stands in the rankings over several tournaments.
export async function MyRankings({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase.rpc("my_tournament_rankings", { p_player: playerId });
  const rows = (data ?? []) as { name: string; token: string; series: string; place: number; points: number }[];
  if (!rows.length) return null;
  const t = await getTranslations("seasonRanking");
  return (
    <section className="card flex flex-col gap-1">
      <h2>{t("title")}</h2>
      <ul className="divide-y divide-slate-100 text-sm">
        {rows.map((r, i) => (
          <li key={i}>
            <Link href={`/t/ranking/${r.token}`} className="flex items-baseline justify-between gap-2 py-2 hover:text-brand">
              <span className="min-w-0"><span className="font-semibold">{r.name}</span>{r.series && <span className="text-slate-500"> · {r.series}</span>}</span>
              <span className="shrink-0">{t("myPlace", { place: r.place, points: r.points })}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
