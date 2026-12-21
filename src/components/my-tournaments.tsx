import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysIso, todayBrussels } from "@/lib/volunteer";

type Playing = { table: number | null; players: string; series: string };
type Row = {
  id: string; name: string; date_from: string | null; date_to: string | null; venue: string | null; token: string;
  series: string[]; playing: Playing | null; umpiring: (Playing & { match_id: string }) | null;
};

// The tournaments of the chosen player: when and where, the table when called, and the result
// form of a match the player umpires. On the home screen only what is due within a week (all = agenda).
export async function MyTournaments({ supabase, all = false }: { supabase: SupabaseClient; all?: boolean }) {
  const { data } = await supabase.rpc("my_tournaments");
  const week = addDaysIso(todayBrussels(), 7);
  const rows = ((data ?? []) as Row[]).filter((r) => all || r.playing || r.umpiring || (r.date_from && r.date_from <= week));
  if (!rows.length) return null;
  const t = await getTranslations("myTournaments");
  const format = await getFormatter();
  const where = (m: Playing) => [m.table ? t("table", { n: m.table }) : null, m.players, m.series].filter(Boolean).join(" · ");
  return (
    <section className="flex flex-col gap-2">
      <h2 className="section-title">{t("title")}</h2>
      {rows.map((r) => (
        <div key={r.id} className="card flex flex-col gap-3">
          <Link href={`/t/${r.token}`} className="flex items-center justify-between gap-2 hover:text-brand">
            <span className="min-w-0">
              <span className="block font-bold">{r.name}</span>
              <span className="block text-sm text-slate-500">
                {[r.date_from && format.dateTime(new Date(`${r.date_from}T12:00:00Z`), { weekday: "short", day: "numeric", month: "long" }), r.venue, r.series.join(", ")].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          {r.playing && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <span className="block font-bold">{t("playNow")}</span>
              {where(r.playing)}
            </p>
          )}
          {r.umpiring && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950">
              <span>
                <span className="block font-bold">{t("umpireNow")}</span>
                {where(r.umpiring)}
              </span>
              <Link href={`/umpire/${r.umpiring.match_id}`} className="btn-primary">{t("enter")}</Link>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
