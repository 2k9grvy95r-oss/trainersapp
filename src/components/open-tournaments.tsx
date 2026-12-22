import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enrolTournament } from "@/app/(app)/competition-actions";

type Series = { id: string; name: string; start: string | null; open: boolean; count: number; mine: boolean; listed: boolean };
type Row = { id: string; name: string; date: string | null; venue: string | null; until: string | null; note: string | null; organiser: string | null; series: Series[] };

// Tournaments of the own club, province, wing or federation that take enrolments: per series in or out.
export async function OpenTournaments({ supabase, playerId, back }: { supabase: SupabaseClient; playerId: string; back: string }) {
  const { data } = await supabase.rpc("tournament_signup_list", { p_player: playerId });
  const rows = ((data ?? []) as Row[]).filter((r) => r.series.length);
  if (!rows.length) return null;
  const t = await getTranslations("competitionExtra");
  const format = await getFormatter();
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { weekday: "short", day: "numeric", month: "long" });
  return (
    <section id="enrol" className="flex flex-col gap-2">
      <h2 className="section-title">{t("enrolTitle")}</h2>
      {rows.map((r) => (
        <div key={r.id} className="card flex flex-col gap-2">
          <div>
            <p className="font-bold">{r.name}</p>
            <p className="text-sm text-slate-500">{[r.date && day(r.date), r.venue, r.organiser].filter(Boolean).join(" · ")}</p>
            {r.until && <p className="text-sm font-semibold text-amber-800">{t("enrolUntil", { date: day(r.until) })}</p>}
          </div>
          {r.note && <p className="whitespace-pre-line text-sm">{r.note}</p>}
          <ul className="flex flex-col divide-y divide-slate-100">
            {r.series.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold">{s.name}</span>
                  <span className="text-slate-500">{[s.start?.slice(0, 5), t("enrolled", { count: s.count })].filter(Boolean).join(" · ")}</span>
                </span>
                {s.listed && !s.mine ? (
                  <span className="text-sm font-semibold text-emerald-700">{t("isListed")}</span>
                ) : !s.open ? (
                  <span className="text-sm text-slate-500">{s.mine ? t("isListed") : t("closed")}</span>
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
