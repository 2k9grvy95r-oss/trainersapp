import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addInjury, deleteAbsence, reportAbsence, setInjuryRecovered } from "@/app/(app)/players/actions";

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
  const today = new Date().toISOString().slice(0, 10);
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 90);
  const sinceDate = since.toISOString().slice(0, 10);

  const [{ data: canInjury }, { data: absences }, { data: attendance }, { data: aspects }, { data: exRatings }, { data: matches }] = await Promise.all([
    supabase.rpc("can_view_injury", { p_player: playerId }),
    supabase.from("absence").select("id, from_date, to_date, reason, remark").eq("player_id", playerId).gte("to_date", today).order("from_date"),
    supabase.from("attendance").select("status, training!inner(date)").eq("player_id", playerId).gte("training.date", sinceDate),
    supabase.from("player_aspect_rating").select("aspect, stars, rated_on").eq("player_id", playerId).gte("rated_on", sinceDate),
    supabase
      .from("player_exercise_rating")
      .select("stars, note, rated_at, training_exercise(exercise(number, variant, title))")
      .eq("player_id", playerId)
      .order("rated_at", { ascending: false })
      .limit(10),
    supabase
      .from("match")
      .select("id, event_id, opponent_name, sets, won, event!inner(name, date), match_rating(stars), match_note(kind, text)")
      .eq("player_id", playerId)
      .order("created_at", { ascending: false })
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
                <form action={deleteAbsence}>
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
        <form action={reportAbsence} className="grid gap-2 sm:grid-cols-4">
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
          <form action={addInjury} className="grid gap-2 sm:grid-cols-3">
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

      {!!matches?.length && (
        <section id="matches" className="card flex flex-col gap-2">
          <h2 className="font-semibold">{tm("recent")}</h2>
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {matches.map((m) => {
              const ev = m.event as unknown as { name: string; date: string };
              const stars = (m.match_rating ?? []) as { stars: number }[];
              const avgStars = stars.length ? (stars.reduce((x, r) => x + r.stars, 0) / stars.length).toFixed(1) : null;
              const work = ((m.match_note ?? []) as { kind: string; text: string }[]).filter((n) => n.kind === "work_point");
              return (
                <li key={m.id} className="flex flex-col py-1.5">
                  <Link href={`/matches/${m.event_id}/m/${m.id}`} className="text-brand hover:underline">
                    {m.won == null ? "·" : m.won ? "✅" : "❌"} {tm("vs")} {m.opponent_name || tm("unknownOpponent")}
                    {m.sets?.length ? ` (${m.sets.join(" ")})` : ""}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {ev.name} · {date(ev.date)}
                    {avgStars ? ` · ★ ${avgStars}` : ""}
                  </span>
                  {work.length > 0 && (
                    <span className="text-xs text-slate-700">
                      {tm("noteKind.work_point")}: {work.map((n) => n.text).join("; ")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
