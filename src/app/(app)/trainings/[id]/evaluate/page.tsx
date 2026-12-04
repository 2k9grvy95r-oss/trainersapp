import Link from "next/link";
import { StarInput } from "@/components/star-input";
import { FillStars } from "@/components/fill-stars";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { OfflineForms } from "@/components/offline-forms";
import { Flash } from "@/components/flash";
import { CardBadge } from "@/components/card-badge";
import { VisibilityTicks } from "@/components/visibility-ticks";
import { groupPlayers, loadTraining } from "@/lib/trainings";
import { saveAspectRatings, saveAttendance, saveEvaluation, saveExerciseRatings } from "../../evaluate-actions";

const STATUSES = ["present", "late", "absent", "excused", "injured"] as const;
const ASPECTS = ["physical", "mental", "behaviour"] as const;
const DIFFICULTY = ["too_easy", "ok", "too_hard"] as const;

function Stars({ name, value, small }: { name: string; value?: number | null; small?: boolean }) {
  return <StarInput name={name} value={value} small={small} />;
}

// "Na de training": attendance, stars per exercise and per player, quick scores, evaluation.
export default async function EvaluatePage({ params, searchParams }: PageProps<"/trainings/[id]/evaluate">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("evaluate");
  const tt = await getTranslations("trainings");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;
  const { data: canEdit } = await supabase.rpc("can_edit_training", { p_training: id });
  if (!canEdit) notFound();

  const players = await groupPlayers(supabase, training.group_id);
  const ids = players.map((p) => p.id);
  const cards = blocks.flatMap((b) => b.exercises.filter((e) => e.exercise).map((e) => ({ ...e, block: b.name })));
  const exIds = cards.map((c) => c.id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const [{ data: attendance }, { data: absences }, { data: exRatings }, { data: pRatings }, { data: aspects }, { data: evalRow }] =
    await Promise.all([
      supabase.from("attendance").select("player_id, status, remark").eq("training_id", id),
      supabase.from("absence").select("player_id, reason, remark").in("player_id", ids.length ? ids : none).lte("from_date", training.date).gte("to_date", training.date),
      supabase.from("exercise_rating").select("training_exercise_id, stars, difficulty, remark").eq("trainer_id", user!.id).in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("player_exercise_rating").select("training_exercise_id, player_id, stars, note, show_player, show_parents").in("training_exercise_id", exIds.length ? exIds : none),
      supabase.from("player_aspect_rating").select("player_id, aspect, stars, show_player, show_parents").eq("training_id", id).eq("rated_by", user!.id),
      supabase.from("training").select("eval_good, eval_next, status").eq("id", id).single(),
    ]);
  const att = new Map((attendance ?? []).map((a) => [a.player_id as string, a]));
  const abs = new Map((absences ?? []).map((a) => [a.player_id as string, a]));
  const exR = new Map((exRatings ?? []).map((r) => [r.training_exercise_id as string, r]));
  const pR = new Map((pRatings ?? []).map((r) => [`${r.training_exercise_id}:${r.player_id}`, r]));
  const asp = new Map((aspects ?? []).map((r) => [`${r.aspect}:${r.player_id}`, r.stars as number]));
  // Only players who were there can be rated.
  const present = players.filter((p) => {
    const s = att.get(p.id)?.status;
    return s === "present" || s === "late";
  });
  const hidden = <input type="hidden" name="training_id" value={id} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/trainings/${id}`} className="text-sm text-brand hover:underline">
          ← {training.training_group?.name} · {format.dateTime(new Date(training.date), { dateStyle: "medium" })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
      </div>
      <Flash msg={msg} />
      <OfflineForms />

      <section id="attendance" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("attendance")}</h2>
        {!players.length ? (
          <p className="text-sm text-slate-600">{t("noPlayers")}</p>
        ) : (
          <form action={saveAttendance} data-offline="attendance" className="flex flex-col gap-2">
            {hidden}
            <ul className="flex flex-col divide-y divide-slate-100">
              {players.map((p) => {
                const a = att.get(p.id);
                const ab = abs.get(p.id);
                const status = a?.status ?? (ab ? (ab.reason === "injury" ? "injured" : "excused") : "present");
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <input type="hidden" name="player_id" value={p.id} />
                    <span>
                      {p.first_name} {p.last_name}
                      {ab && <span className="ml-1 text-xs text-amber-700">· {t("reported", { reason: t(`reason.${ab.reason}`) })}</span>}
                    </span>
                    <span className="flex gap-1">
                      <select name={`status_${p.id}`} defaultValue={status} className="input py-1 text-sm" aria-label={t("attendance")}>
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {t(`status.${s}`)}
                          </option>
                        ))}
                      </select>
                      <input name={`remark_${p.id}`} defaultValue={a?.remark ?? ""} placeholder={t("remark")} aria-label={t("remark")} className="input w-32 py-1 text-sm" />
                    </span>
                  </li>
                );
              })}
            </ul>
            <button className="btn-primary self-start">{tt("save")}</button>
          </form>
        )}
      </section>

      {cards.map((c) => {
        const own = exR.get(c.id);
        return (
          <section key={c.id} id={`ex-${c.id}`} className="card flex flex-col gap-3">
            <h2 className="flex items-center gap-2 font-semibold">
              <CardBadge type={c.exercise!.card_type} label={c.label} /> <span className="text-sm font-normal text-slate-500">{c.block}</span>
            </h2>
            <form action={saveExerciseRatings} data-offline="exerciseRatings" className="flex flex-col gap-2">
              {hidden}
              <input type="hidden" name="training_exercise_id" value={c.id} />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>{t("howWasExercise")}</span>
                <Stars name="stars" value={own?.stars} />
                <select name="difficulty" defaultValue={own?.difficulty ?? ""} className="input py-1 text-sm" aria-label={t("difficulty")}>
                  <option value="">{t("difficulty")}</option>
                  {DIFFICULTY.map((d) => (
                    <option key={d} value={d}>
                      {t(`difficultyValue.${d}`)}
                    </option>
                  ))}
                </select>
                <input name="remark" defaultValue={own?.remark ?? ""} placeholder={t("remark")} aria-label={t("remark")} className="input flex-1 py-1 text-sm" />
              </div>
              {present.length > 0 ? (
                <ul className="flex flex-col divide-y divide-slate-100 text-sm">
                  {present.map((p) => {
                    const r = pR.get(`${c.id}:${p.id}`);
                    return (
                      <li key={p.id} className="flex items-center justify-between gap-2 py-1">
                        <input type="hidden" name="player_id" value={p.id} />
                        <span>
                          {p.first_name} {p.last_name}
                        </span>
                        <span className="flex gap-1">
                          <Stars name={`stars_${p.id}`} value={r?.stars} small />
                          <input name={`note_${p.id}`} defaultValue={r?.note ?? ""} placeholder={t("note")} aria-label={t("note")} className="input w-32 py-1 text-sm" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-slate-500">{t("attendanceFirst")}</p>
              )}
              {(() => {
                const first = (pRatings ?? []).find((r) => r.training_exercise_id === c.id);
                return <VisibilityTicks player={first?.show_player ?? true} parents={first?.show_parents ?? true} />;
              })()}
              <div className="flex flex-wrap gap-2">
                <FillStars label={t("fillThree")} prefix="stars_" />
                <button className="btn-secondary self-start">{tt("save")}</button>
              </div>
            </form>
          </section>
        );
      })}

      <section id="aspects" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("aspects")}</h2>
        <p className="text-xs text-slate-500">{t("aspectsHelp")}</p>
        {present.length ? (
          <form action={saveAspectRatings} data-offline="aspectRatings" className="flex flex-col gap-2">
            {hidden}
            <input type="hidden" name="date" value={training.date} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="py-1"></th>
                    {ASPECTS.map((a) => (
                      <th key={a} className="py-1">
                        {t(`aspect.${a}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {present.map((p) => (
                    <tr key={p.id} className="border-t border-slate-100">
                      <td className="py-1 pr-2">
                        <input type="hidden" name="player_id" value={p.id} />
                        {p.first_name} {p.last_name.slice(0, 1)}.
                      </td>
                      {ASPECTS.map((a) => (
                        <td key={a} className="py-1 pr-1">
                          <Stars name={`${a}_${p.id}`} value={asp.get(`${a}:${p.id}`)} small />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <VisibilityTicks player={aspects?.[0]?.show_player ?? true} parents={aspects?.[0]?.show_parents ?? true} />
            <div className="flex flex-wrap gap-2">
              <FillStars label={t("fillThree")} />
              <button className="btn-secondary self-start">{tt("save")}</button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-slate-500">{t("attendanceFirst")}</p>
        )}
      </section>

      <section id="evaluation" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("evaluation")}</h2>
        <form action={saveEvaluation} data-offline="evaluation" className="flex flex-col gap-2">
          {hidden}
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("evalGood")}
            <textarea name="eval_good" rows={2} defaultValue={evalRow?.eval_good ?? ""} className="input" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("evalNext")}
            <textarea name="eval_next" rows={2} defaultValue={evalRow?.eval_next ?? ""} className="input" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="given" defaultChecked={evalRow?.status !== "given"} /> {t("markGiven")}
          </label>
          <button className="btn-primary self-start">{tt("save")}</button>
        </form>
      </section>
    </div>
  );
}
