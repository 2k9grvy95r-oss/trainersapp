import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { MATCH_ASPECTS } from "@/lib/matches";
import { ReportPrintButton } from "@/components/report-print-button";
import { logReportPrintOf } from "../../../report-actions";

type Match = {
  id: string;
  player_id: string;
  opponent_name: string | null;
  opponent_ranking: string | null;
  sets: string[] | null;
  set_score: string | null;
  serie: string | null;
  won: boolean | null;
  player: { first_name: string; last_name: string; ranking: string | null } | null;
  match_rating: { aspect: string; stars: number; note: string | null; show_player: boolean; show_parents: boolean }[];
  match_note: { kind: string; text: string; show_player: boolean; show_parents: boolean }[];
};
type Review = {
  player_id: string;
  technique: number | null;
  tactics: number | null;
  physical: number | null;
  mental: number | null;
  behaviour: number | null;
  went_well: string | null;
  work_points: string | null;
  report: string | null;
  show_player: boolean;
  show_parents: boolean;
  player: { first_name: string; last_name: string } | null;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

// Printable report of one match day: per player the games with sets, the coach's stars
// per aspect and the notes. What a reader may see is decided by the database rules.
export default async function MatchDayReportPage({ params }: PageProps<"/matches/[id]/report">) {
  const { id } = await params;
  const t = await getTranslations("matchReport");
  const tm = await getTranslations("matches");
  const tr = await getTranslations("report");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: event } = await supabase
    .from("event")
    .select("id, kind, name, date, location, score, division, week_name, club(name)")
    .eq("id", id)
    .maybeSingle();
  if (!event) notFound();
  const [{ data: matchRows }, { data: reviewRows }, { data: me }] = await Promise.all([
    supabase
      .from("match")
      .select(
        "id, player_id, opponent_name, opponent_ranking, sets, set_score, serie, won, player(first_name, last_name, ranking), match_rating(aspect, stars, note, show_player, show_parents), match_note(kind, text, show_player, show_parents)",
      )
      .eq("event_id", id)
      .order("tabt_position", { nullsFirst: false })
      .order("created_at"),
    supabase
      .from("event_review")
      .select("player_id, technique, tactics, physical, mental, behaviour, went_well, work_points, report, show_player, show_parents, player(first_name, last_name)")
      .eq("event_id", id),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  const matches = (matchRows ?? []) as unknown as Match[];
  const reviews = (reviewRows ?? []) as unknown as Review[];

  // Group the games per player, in the order they were played.
  const players = new Map<string, { name: string; ranking: string | null; matches: Match[] }>();
  for (const m of matches) {
    const p = players.get(m.player_id) ?? {
      name: m.player ? `${m.player.first_name} ${m.player.last_name}` : "?",
      ranking: m.player?.ranking ?? null,
      matches: [],
    };
    p.matches.push(m);
    players.set(m.player_id, p);
  }
  const club = event.club as unknown as { name: string } | null;
  const played = matches.filter((m) => m.won != null).length;
  const won = matches.filter((m) => m.won).length;
  const labels = { wentWell: t("wentWell"), workPoints: t("workPoints"), coachReport: t("coachReport") };
  const trainerOnly = (x: { show_player: boolean; show_parents: boolean }) => !x.show_player && !x.show_parents;

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/matches/${id}`} className="text-sm text-brand hover:underline print:hidden">
            ← {event.name}
          </Link>
          <h1 className="text-2xl font-bold">
            {t("title")}: {event.name}
          </h1>
          <p className="text-sm text-slate-600">
            {tm(`kind.${event.kind}`)} · {format.dateTime(new Date(event.date), { dateStyle: "full" })}
            {event.location ? ` · ${event.location}` : ""} · {club?.name}
          </p>
          {(event.score || event.division) && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              {event.score && <span className="rounded bg-slate-900 px-2 py-0.5 font-bold text-white print:bg-transparent print:text-slate-900">{event.score}</span>}
              {event.division && <span>{event.division}</span>}
              {event.week_name && <span>· {tm("week", { week: event.week_name })}</span>}
            </p>
          )}
        </div>
        <ReportPrintButton log={logReportPrintOf.bind(null, "event", id)} label={tr("pdf")} />
      </div>

      <section className="grid grid-cols-3 gap-2">
        {[
          [t("players"), String(players.size)],
          [t("games"), `${won}/${played}`],
          [t("winPct"), played ? `${Math.round((100 * won) / played)}%` : "–"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
          </div>
        ))}
      </section>

      {!players.size && !reviews.length && <p className="card text-sm text-slate-600">{t("empty")}</p>}

      {[...players.entries()].map(([pid, p]) => {
        const ratings = p.matches.flatMap((m) => m.match_rating ?? []);
        const notes = p.matches.flatMap((m) => m.match_note ?? []);
        const review = reviews.find((r) => r.player_id === pid);
        const w = p.matches.filter((m) => m.won).length;
        return (
          <section key={pid} className="card flex flex-col gap-2 break-inside-avoid">
            <h2 className="flex flex-wrap items-baseline gap-2 font-semibold">
              {p.name}
              {p.ranking && <span className="font-mono text-xs text-slate-500">{p.ranking}</span>}
              <span className="text-sm font-normal text-slate-600">{tm("record", { won: w, lost: p.matches.length - w })}</span>
            </h2>
            <ul className="text-sm">
              {p.matches.map((m) => (
                <li key={m.id}>
                  {m.won == null ? "·" : m.won ? "✅" : "❌"} {tm("vs")} {m.opponent_name || tm("unknownOpponent")}
                  {m.opponent_ranking ? ` (${m.opponent_ranking})` : ""}
                  {m.sets?.length ? <span className="ml-1 text-slate-500">{m.sets.join(" ")}</span> : m.set_score ? <span className="ml-1 text-slate-500">{m.set_score}</span> : null}
                  {m.serie ? <span className="ml-1 text-xs text-slate-400">{m.serie}</span> : null}
                </li>
              ))}
            </ul>
            {(ratings.length > 0 || review) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {MATCH_ASPECTS.map((a) => {
                  const fromMatches = avg(ratings.filter((r) => r.aspect === a).map((r) => r.stars));
                  const value = fromMatches ?? review?.[a] ?? null;
                  return value == null ? null : (
                    <span key={a}>
                      {tm(`aspect.${a}`)}: <strong className="text-amber-600">★ {value.toFixed(1)}</strong>
                    </span>
                  );
                })}
              </div>
            )}
            {notes.length > 0 && (
              <ul className="text-sm">
                {notes.map((n, i) => (
                  <li key={i}>
                    {n.kind === "good" ? "👍" : "🎯"} {n.text}
                    {trainerOnly(n) && <span title={t("trainersOnly")}> 🔒</span>}
                  </li>
                ))}
              </ul>
            )}
            {ratings.filter((r) => r.note).map((r, i) => (
              <p key={i} className="text-sm text-slate-700">
                <em>{tm(`aspect.${r.aspect}`)}:</em> {r.note}
                {trainerOnly(r) && <span title={t("trainersOnly")}> 🔒</span>}
              </p>
            ))}
            {review && <ReviewText review={review} labels={labels} />}
            <Link href={`/players/${pid}/report`} className="text-xs text-brand hover:underline print:hidden">
              {tr("title")} →
            </Link>
          </section>
        );
      })}

      {/* Tournament days without games entered: only the coach's review. */}
      {reviews
        .filter((r) => !players.has(r.player_id))
        .map((r) => (
          <section key={r.player_id} className="card flex flex-col gap-2 break-inside-avoid">
            <h2 className="font-semibold">{r.player ? `${r.player.first_name} ${r.player.last_name}` : "?"}</h2>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {MATCH_ASPECTS.map((a) =>
                r[a] == null ? null : (
                  <span key={a}>
                    {tm(`aspect.${a}`)}: <strong className="text-amber-600">★ {r[a]}</strong>
                  </span>
                ),
              )}
            </div>
            <ReviewText review={r} labels={labels} />
          </section>
        ))}

      <p className="text-xs text-slate-500">
        {tr("footer", { name: me?.full_name || me?.email || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}

function ReviewText({ review, labels }: { review: Review; labels: { wentWell: string; workPoints: string; coachReport: string } }) {
  const lock = !review.show_player && !review.show_parents ? " 🔒" : "";
  return (
    <div className="flex flex-col gap-1 text-sm">
      {review.went_well && (
        <p>
          <strong>{labels.wentWell}{lock}:</strong> {review.went_well}
        </p>
      )}
      {review.work_points && (
        <p>
          <strong>{labels.workPoints}{lock}:</strong> {review.work_points}
        </p>
      )}
      {review.report && (
        <p>
          <strong>{labels.coachReport}{lock}:</strong> {review.report}
        </p>
      )}
    </div>
  );
}
