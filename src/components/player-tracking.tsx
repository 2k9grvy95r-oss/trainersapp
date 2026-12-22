import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MATCH_ASPECTS } from "@/lib/matches";
import { addInjury, deleteAbsence, reportAbsence, setInjuryRecovered } from "@/app/(app)/players/actions";
import { brusselsToday } from "@/lib/live";

const REASONS = ["illness", "injury", "school", "other"] as const;
const ASPECTS = ["physical", "mental", "behaviour"] as const;

// Absences, injuries and evolution of one player. Viewing injuries and evaluations
// by staff is written to the audit log.
export async function PlayerTracking({
  supabase,
  playerId,
  access,
}: {
  supabase: SupabaseClient;
  playerId: string;
  access: string | null;
}) {
  const t = await getTranslations("tracking");
  const tm = await getTranslations("matches");
  const te = await getTranslations("evaluate");
  const format = await getFormatter();
  const today = brusselsToday();
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 90);
  const sinceDate = since.toISOString().slice(0, 10);

  // Internal notes: the database only returns them to staff (trainers, coaches, TD).
  const { data: staffNotes } =
    access === "staff"
      ? await supabase
          .from("staff_note")
          .select("id, text, updated_at, profile:created_by(full_name)")
          .eq("player_id", playerId)
          .order("updated_at", { ascending: false })
          .limit(20)
      : { data: [] };
  const internalNotes = (staffNotes ?? []) as unknown as { id: string; text: string; updated_at: string; profile: { full_name: string | null } | null }[];
  const [{ data: canInjury }, { data: absences }, { data: attendance }, { data: aspects }, { data: exRatings }, { data: matches }, { data: eventReviews }] = await Promise.all([
    supabase.rpc("can_view_injury", { p_player: playerId }),
    supabase.from("absence").select("id, from_date, to_date, reason, remark").eq("player_id", playerId).gte("to_date", today).order("from_date"),
    supabase.from("attendance").select("status, training!inner(date)").eq("player_id", playerId).gte("training.date", sinceDate).lte("training.date", today),
    supabase.from("player_aspect_rating").select("aspect, stars, rated_on").eq("player_id", playerId).gte("rated_on", sinceDate),
    supabase
      .from("player_exercise_rating")
      .select("stars, note, rated_at, training_exercise(exercise(number, variant, title))")
      .eq("player_id", playerId)
      .order("rated_at", { ascending: false })
      .limit(10),
    supabase
      .from("match")
      .select("id, event_id, opponent_name, opponent_ranking, sets, set_score, serie, won, event!inner(name, date, kind, score), match_rating(aspect, stars, note), match_note(kind, text)")
      .eq("player_id", playerId)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("event_review")
      .select("event_id, technique, tactics, physical, mental, behaviour, went_well, work_points, report, updated_at, event(name, date, kind), profile(full_name)")
      .eq("player_id", playerId)
      .order("updated_at", { ascending: false })
      .limit(10),
  ]);
  const { data: injuries } = canInjury
    ? await supabase.from("injury").select("id, kind, start_date, expected_return, status, notes").eq("player_id", playerId).order("start_date", { ascending: false })
    : { data: null };
  if (access === "staff") {
    if (canInjury) await supabase.rpc("log_view", { p_action: "VIEW_INJURY", p_player: playerId });
    await supabase.rpc("log_view", { p_action: "VIEW_EVALUATION", p_player: playerId });
  }

  const att = attendance ?? [];
  const presentCount = att.filter((a) => a.status === "present" || a.status === "late").length;
  const avg = (a: string) => {
    const xs = (aspects ?? []).filter((r) => r.aspect === a).map((r) => r.stars as number);
    return xs.length ? (xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(1) : "–";
  };
  const date = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });
  const pid = <input type="hidden" name="player_id" value={playerId} />;

  return (
    <>
      <section id="absences" className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("absences")}</h2>
        {absences?.length ? (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {absences.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
                <span>
                  {date(a.from_date)}
                  {a.to_date !== a.from_date ? ` – ${date(a.to_date)}` : ""} · {te(`reason.${a.reason}`)}
                  {a.remark ? ` · ${a.remark}` : ""}
                </span>
                <form action={deleteAbsence} data-confirm>
                  {pid}
                  <input type="hidden" name="id" value={a.id} />
                  <button className="text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t("noAbsences")}</p>
        )}
        <form action={reportAbsence} className="grid gap-2 grid-cols-1 sm:grid-cols-4">
          {pid}
          <label className="flex flex-col text-xs text-slate-600">
            {t("fromDate")}
            <input name="from_date" type="date" required defaultValue={today} className="input" />
          </label>
          <label className="flex flex-col text-xs text-slate-600">
            {t("toDate")}
            <input name="to_date" type="date" className="input" />
          </label>
          <label className="flex flex-col text-xs text-slate-600">
            {t("reason")}
            <select name="reason" defaultValue="illness" className="input">
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {te(`reason.${r}`)}
                </option>
              ))}
            </select>
          </label>
          <input name="remark" placeholder={te("remark")} aria-label={te("remark")} className="input self-end" />
          <button className="btn-secondary sm:col-span-4">{t("report")}</button>
        </form>
      </section>

      {canInjury && (
        <section id="injuries" className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("injuries")}</h2>
          <p className="text-xs text-slate-500">{t("injuriesHelp")}</p>
          {injuries?.length ? (
            <ul className="flex flex-col divide-y divide-slate-100 text-sm">
              {injuries.map((i) => (
                <li key={i.id} className={`flex items-center justify-between gap-2 py-1.5 ${i.status === "recovered" ? "opacity-60" : ""}`}>
                  <span>
                    <span className="font-medium">{i.kind}</span> · {date(i.start_date)}
                    {i.expected_return ? ` → ${date(i.expected_return)}` : ""}
                    {i.notes ? ` · ${i.notes}` : ""}
                  </span>
                  <form action={setInjuryRecovered}>
                    {pid}
                    <input type="hidden" name="id" value={i.id} />
                    <input type="hidden" name="recovered" value={String(i.status !== "recovered")} />
                    <button className="text-brand hover:underline">{i.status === "recovered" ? t("activeAgain") : t("recovered")}</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">{t("noInjuries")}</p>
          )}
          <form action={addInjury} className="grid gap-2 grid-cols-1 sm:grid-cols-3">
            {pid}
            <input name="kind" required placeholder={t("kind")} aria-label={t("kind")} className="input sm:col-span-3" />
            <label className="flex flex-col text-xs text-slate-600">
              {t("since")}
              <input name="start_date" type="date" required defaultValue={today} className="input" />
            </label>
            <label className="flex flex-col text-xs text-slate-600">
              {t("expectedReturn")}
              <input name="expected_return" type="date" className="input" />
            </label>
            <input name="notes" placeholder={te("remark")} aria-label={te("remark")} className="input self-end" />
            <button className="btn-secondary sm:col-span-3">{t("addInjury")}</button>
          </form>
        </section>
      )}

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("evolution")}</h2>
        <p className="text-sm">
          {t("attendanceRate", { present: presentCount, total: att.length })}
        </p>
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          {ASPECTS.map((a) => (
            <div key={a} className="rounded-lg bg-slate-50 p-2">
              <div className="text-xs text-slate-500">{te(`aspect.${a}`)}</div>
              <div className="text-lg font-bold">{avg(a)} ★</div>
            </div>
          ))}
        </div>
        {!!exRatings?.length && (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {exRatings.map((r, i) => {
              const ex = (r.training_exercise as unknown as { exercise: { number: number | null; variant: string | null; title: string | null } | null } | null)?.exercise;
              return (
                <li key={i} className="flex justify-between gap-2 py-1">
                  <span>
                    {ex ? (ex.number != null ? `${ex.number}${ex.variant ?? ""}` : ex.title) : "–"}
                    {r.note ? ` · ${r.note}` : ""}
                  </span>
                  <span>
                    {"★".repeat(r.stars as number)} <span className="text-slate-400">{format.dateTime(new Date(r.rated_at as string), { dateStyle: "short" })}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-slate-500">{t("evolutionHelp")}</p>
      </section>

      {(!!matches?.length || !!eventReviews?.length) && (
        <section id="matches" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{tm("recent")}</h2>
          {!!eventReviews?.length && (
            <ul className="flex flex-col gap-2 text-sm">
              {eventReviews.map((r, i) => {
                const ev = r.event as unknown as { name: string; date: string; kind: string } | null;
                const coach = (r.profile as unknown as { full_name: string | null } | null)?.full_name;
                const stars = MATCH_ASPECTS.map((a) => [a, r[a] as number | null] as const).filter(([, v]) => v);
                return (
                  <li key={i} className="rounded-lg bg-amber-50 p-2">
                    <Link href={`/matches/${r.event_id}#reviews`} className="font-medium text-brand hover:underline">
                      {tm("reviewTitle")}: {ev?.name}
                    </Link>
                    <span className="ml-1 text-xs text-slate-500">
                      {ev ? `${tm(`kind.${ev.kind}`)} · ${date(ev.date)}` : ""}
                    </span>
                    {stars.length > 0 && (
                      <p className="flex flex-wrap gap-x-3 text-xs">
                        {stars.map(([a, v]) => (
                          <span key={a}>
                            {tm(`aspect.${a}`)} <span className="text-amber-600">{"★".repeat(v!)}</span>
                          </span>
                        ))}
                      </p>
                    )}
                    {r.went_well && <p>👍 {r.went_well}</p>}
                    {r.work_points && <p>🎯 {r.work_points}</p>}
                    {r.report && <p className="whitespace-pre-line text-slate-700">{r.report}</p>}
                    {coach && <p className="text-xs text-slate-500">— {coach}</p>}
                  </li>
                );
              })}
            </ul>
          )}
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {[...(matches ?? [])]
              .sort((a, b) => String((b.event as unknown as { date: string }).date).localeCompare(String((a.event as unknown as { date: string }).date)))
              .map((m) => {
              const ev = m.event as unknown as { name: string; date: string; kind: string; score: string | null };
              const ratings = (m.match_rating ?? []) as { aspect: string; stars: number; note: string | null }[];
              const avgStars = ratings.length ? (ratings.reduce((x, r) => x + r.stars, 0) / ratings.length).toFixed(1) : null;
              const notes = (m.match_note ?? []) as { kind: string; text: string }[];
              const good = notes.filter((n) => n.kind === "good");
              const work = notes.filter((n) => n.kind === "work_point");
              const remarks = ratings.filter((r) => r.note);
              return (
                <li key={m.id} className="flex flex-col py-1.5">
                  <Link href={`/matches/${m.event_id}/m/${m.id}`} className="text-brand hover:underline">
                    {m.won == null ? "·" : m.won ? "✅" : "❌"} {tm("vs")} {m.opponent_name || tm("unknownOpponent")}
                    {m.opponent_ranking ? ` (${m.opponent_ranking})` : ""}
                    {m.sets?.length ? ` · ${m.sets.join(" ")}` : m.set_score ? ` · ${m.set_score}` : ""}{m.serie ? ` · ${m.serie}` : ""}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {ev.name} · {date(ev.date)}
                    {avgStars ? ` · ★ ${avgStars}` : ""}
                  </span>
                  {good.length > 0 && <span className="text-xs text-slate-700">👍 {good.map((n) => n.text).join("; ")}</span>}
                  {work.length > 0 && <span className="text-xs text-slate-700">🎯 {work.map((n) => n.text).join("; ")}</span>}
                  {remarks.length > 0 && (
                    <span className="text-xs text-slate-700">
                      💬 {remarks.map((r) => `${tm(`aspect.${r.aspect}`)}: ${r.note}`).join("; ")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {internalNotes.length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">🔒 {te("internalNotes")}</h2>
          <p className="-mt-1 text-xs text-slate-500">{te("noteInternalHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {internalNotes.map((n) => (
              <li key={n.id} className="flex flex-col py-1.5">
                <span className="whitespace-pre-line">{n.text}</span>
                <span className="text-xs text-slate-500">
                  {date(n.updated_at.slice(0, 10))}
                  {n.profile?.full_name ? ` · ${n.profile.full_name}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
