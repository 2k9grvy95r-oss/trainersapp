import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getCurrentContext } from "@/lib/context";
import { requireUser } from "@/lib/supabase/server";

type Line = { pos: number | null; team: string; played: number | null; won: number | null; lost: number | null; draw: number | null; points: number | null };
type Team = { team: string; division_id: number; division: string | null; rows: Line[]; updated_at: string; own_line: number | null };

// Standing of the division of every team of the club, as TabT publishes it (nightly, and during match evenings).
export default async function StandingsPage({ searchParams }: PageProps<"/matches/standings">) {
  const { club: asked } = await searchParams;
  const t = await getTranslations("competitionExtra");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  let club = typeof asked === "string" && /^[0-9a-f-]{36}$/.test(asked) ? asked : null;
  if (!club) {
    const { current } = await getCurrentContext(supabase, user!.id);
    if (current?.scope_type === "club") club = current.scope_id;
    if (!club && current?.player_id) {
      const { data } = await supabase.from("player").select("club_id").eq("id", current.player_id).maybeSingle();
      club = data?.club_id ?? null;
    }
  }
  const { data } = club ? await supabase.rpc("club_standings", { p_club: club }) : { data: [] };
  const teams = (data ?? []) as Team[];
  const updated = teams.map((x) => x.updated_at).sort().at(-1);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/matches" className="text-sm text-slate-500 hover:text-brand">← {t("matches")}</Link>
        <h1 className="page-title">{t("standings")}</h1>
        {updated && <p className="text-sm text-slate-500">{t("updated", { at: format.dateTime(new Date(updated), { dateStyle: "medium", timeStyle: "short" }) })}</p>}
      </div>
      {!teams.length && <p className="card text-slate-600">{t("noStandings")}</p>}
      {teams.map((x) => {
        const own = x.own_line == null ? null : x.rows[x.own_line];
        return (
          <details key={`${x.team}-${x.division_id}`} className="card group" open={teams.length === 1}>
            <summary className="flex cursor-pointer list-none items-center gap-3">
              <span className="date-tile bg-teal-50 text-brand">
                <span className="text-xl font-black">{own?.pos ?? "·"}</span>
                <span className="text-[10px] opacity-70">{t("of", { n: x.rows.length })}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{x.team}</span>
                <span className="block text-sm text-slate-500">{x.division}</span>
              </span>
              {own && <span className="shrink-0 text-sm font-semibold">{t("pts", { n: own.points ?? 0 })}</span>}
              <span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span>
            </summary>
            <table className="mt-3 w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-1 text-left" scope="col">#</th>
                  <th className="text-left" scope="col">{t("team")}</th>
                  {(["played", "won", "draw", "lost", "points"] as const).map((k) => (
                    <th key={k} scope="col" className="px-1 text-right"><abbr title={t(k)} className="no-underline">{t(`short.${k}`)}</abbr></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {x.rows.map((r, i) => (
                  <tr key={i} className={`border-t border-slate-100 ${i === x.own_line ? "bg-teal-50 font-bold" : ""}`}>
                    <td className="py-1.5 pl-1">{r.pos}</td>
                    <td className="break-words">{r.team}</td>
                    {(["played", "won", "draw", "lost", "points"] as const).map((k) => (
                      <td key={k} className="px-1 text-right tabular-nums">{r[k] ?? "·"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        );
      })}
    </div>
  );
}
