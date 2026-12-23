import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { todayBrussels } from "@/lib/volunteer";
import { RsvpList } from "@/components/training-rsvp";
import { TrialList } from "@/components/trial-list";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { Icon } from "@/components/icons";
import { pickTab } from "@/lib/tabs";
import { CardBadge } from "@/components/card-badge";
import { TrainingParams } from "@/components/training-params";
import { TrainingTrainers } from "@/components/training-trainers";
import { OfflineReady } from "@/components/offline-ready";
import { RecurrencePicker } from "@/components/recurrence-picker";
import { recurrenceLabels } from "@/components/recurrence-labels";
import { loadHolidays, seriesDefaultUntil } from "@/lib/holidays";
import { focusName } from "@/components/player-analysis";
import { CARD_TYPES, exerciseLabel, withTranslations, type ExerciseRow } from "@/lib/exercises";
import { EXECUTION_FORMS, guideTips, periodMix, type Period } from "@/lib/guide";
import { BLOCK_GOALS, groupPlayers, loadTraining, rotation, themeName, trainerName, TRAINING_STATUS } from "@/lib/trainings";
import {
  addBlock,
  addExercise,
  copyTraining,
  deleteBlock,
  deleteTraining,
  moveBlock,
  planTraining,
  removeExercise,
  saveAsTemplate,
  setExecution,
  trainerOptions,
  updateBlock,
  updateTraining,
} from "../actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function TrainingPage({ params, searchParams }: PageProps<"/trainings/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const pick = one(sp.pick);
  const q = one(sp.q).trim();
  const type = one(sp.type);
  const tab = pick ? "blocks" : await pickTab(sp, `/trainings/${id}`, ["blocks", "settings", "guide", "copy"]);
  const t = await getTranslations("trainings");
  const ttg = await getTranslations("together");
  const tgd = await getTranslations("guide");
  const te = await getTranslations("trainingEnums");
  const tc = await getTranslations("enums");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;
  const [{ data: canEdit }, { data: themes }, players, { data: canPlan }] = await Promise.all([
    supabase.rpc("can_edit_training", { p_training: id }),
    supabase.from("theme").select("id, name_nl, name_fr, name_en").order("name_nl"),
    groupPlayers(supabase, training.group_id),
    supabase.rpc("can_plan_group", { p_group: training.group_id }),
  ]);
  // Trainer 1 (or whoever plans for the group) chooses the trainers and who scores.
  const canChooseTrainers = !!canEdit && (training.trainer_id === user!.id || !!canPlan);
  const trainerList = canChooseTrainers ? await trainerOptions(training.group_id) : [];
  const t1 = trainerName(training.trainer);
  const t2 = trainerName(training.co_trainer);
  if (training.co_trainer_id && !trainerList.some((o) => o.id === training.co_trainer_id)) {
    trainerList.push({ id: training.co_trainer_id, name: t2 });
  }

  // Suggestions from the group's analysis: main focus areas, and cards for the open block.
  const pickBlock = blocks.find((b) => b.id === pick);
  const [{ data: groupFocus }, { data: suggested }, { data: areas }] = canEdit
    ? await Promise.all([
        supabase.rpc("training_group_focus", { p_training: id }),
        pick && !q && !type
          ? supabase.rpc("suggest_exercises_for_training", {
              p_training: id,
              p_card_type: pickBlock?.suggested_card_type ?? null,
              p_limit: 8,
            })
          : Promise.resolve({ data: [] }),
        supabase.from("focus_area").select("code, name_nl, name_fr, name_en"),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const focusMap = new Map(((areas ?? []) as { code: string; name_nl: string; name_fr: string; name_en: string }[]).map((f) => [f.code, f]));
  const fname = (code: string) => focusName(focusMap.get(code), locale, code);
  const suggestions = (suggested ?? []) as {
    exercise_id: string;
    number: number | null;
    variant: string | null;
    title: string | null;
    card_type: string;
    focus: string;
    players: number;
  }[];

  // Exercise picker for one block: search the bank by number or text.
  let found: (ExerciseRow & { untranslated: boolean })[] = [];
  if (canEdit && pick && (q || type)) {
    let query = supabase
      .from("exercise")
      .select("id, owner_id, number, variant, card_type, title, instruction, ball_paths_text")
      .eq("active", true)
      .order("number", { ascending: true, nullsFirst: false })
      .order("variant", { ascending: true, nullsFirst: true })
      .limit(30);
    if (q) {
      const m = q.match(/^(\d+)([a-d])?$/i);
      if (m) {
        query = query.eq("number", Number(m[1]));
        if (m[2]) query = query.eq("variant", m[2].toLowerCase());
      } else {
        const safe = q.replace(/[,()%*\\]/g, " ");
        query = query.or(`ball_paths_text.ilike.%${safe}%,instruction.ilike.%${safe}%,title.ilike.%${safe}%`);
      }
    }
    if ((CARD_TYPES as readonly string[]).includes(type)) query = query.eq("card_type", type);
    if (training.equipment.length === 0) query = query.eq("equipment", "{}");
    const { data } = await query;
    found = await withTranslations(supabase, (data ?? []) as ExerciseRow[], locale);
  }

  const mix = periodMix(training.period as Period | null, blocks);
  const tips = canEdit ? guideTips(training, blocks) : [];
  const total = blocks.reduce((s, b) => s + (b.end_min - b.start_min), 0);
  const tables = training.table_count ?? 0;
  const names = players.map((p) => `${p.first_name} ${p.last_name.slice(0, 1)}.`);
  let round = 0;
  const hidden = <input type="hidden" name="training_id" value={id} />;
  const label = "flex flex-col gap-1 text-sm font-medium";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/trainings" className="text-sm text-brand hover:underline">
          ← {t("back")}
        </Link>
        <section className="hero mt-2 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-white/10 leading-none">
              <span className="font-mono text-[10px] uppercase text-slate-300">
                {format.dateTime(new Date(`${training.date}T12:00:00Z`), { weekday: "short" })}
              </span>
              <span className="text-xl font-black">{Number(training.date.slice(8, 10))}</span>
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-black tracking-tight">{training.training_group?.name}</h1>
              <p className="label">
                {format.dateTime(new Date(training.date), { day: "numeric", month: "long" })}
                {training.start_time ? ` · ${training.start_time.slice(0, 5)}` : ""} · {te(`status.${training.status}`)} ·{" "}
                {t("total", { min: total })}
              </p>
            </div>
          </div>
          {(t1 || t2) && (
            <p className="text-sm text-slate-200">
              {t1 && (
                <span>
                  {t("trainer1")}: <strong>{t1}</strong>
                  {!training.co_trainer_rates || !t2 ? ` (${t("scores")})` : ""}
                </span>
              )}
              {t1 && t2 && " · "}
              {t2 && (
                <span>
                  {t("trainer2")}: <strong>{t2}</strong>
                  {training.co_trainer_rates ? ` (${t("scores")})` : ""}
                </span>
              )}
            </p>
          )}
          {training.lesson_goal && <p className="text-lg font-bold leading-snug">{training.lesson_goal}</p>}
          {training.sub_goal && <p className="text-sm text-slate-300">{training.sub_goal}</p>}
          <div className="flex flex-wrap gap-1.5">
            {[
              training.period ? te(`period.${training.period}`) : null,
              training.level ? "★".repeat(training.level) : null,
              training.age_category ? te(`ageCategory.${training.age_category}`) : null,
              themeName(training.theme, locale),
              ...training.equipment.map((e) => te(`equipment.${e}`)),
              training.series_id ? t("series") : null,
            ]
              .filter(Boolean)
              .map((x, i) => (
                <span key={i} className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-slate-200">
                  {x}
                </span>
              ))}
          </div>
        </section>
      </div>
      {tab && <TabBack href={`/trainings/${id}`} label={t("overview")} tab={tab} />}
      <Flash msg={sp.msg} />
      {canEdit && training.status === "draft" && tab !== "settings" && (
        <section className="card flex flex-col gap-2 border-amber-300 bg-amber-50 text-sm">
          <p>{t("draftHelp")}</p>
          <form action={planTraining} className="flex flex-wrap gap-2">
            {hidden}
            <button className="btn-primary">{t("planIt")}</button>
            {training.series_id && (
              <button name="series" value="1" className="btn-secondary">{t("planSeries")}</button>
            )}
          </form>
        </section>
      )}
      {!tab && canEdit && training.status === "planned" && training.date >= todayBrussels() && (
        <RsvpList supabase={supabase} training={{ id, date: training.date, group_id: training.group_id }} players={players} />
      )}
      {!tab && canEdit && <TrialList supabase={supabase} training={{ id, date: training.date }} />}
      {!tab && (
        <>
          <Link href={`/trainings/${id}/live`} className="flex items-center gap-3 rounded-2xl bg-brand p-4 text-white shadow-sm">
            <Icon name="play" className="h-8 w-8" />
            <span className="flex flex-col">
              <span className="text-lg font-extrabold">{t("live")}</span>
              <span className="text-sm text-teal-100">{t("liveSub")}</span>
            </span>
          </Link>
          <Tiles
            items={[
              { href: `/trainings/${id}?tab=blocks`, title: t("blocksTile"), sub: t("blocksSub", { count: blocks.length, min: total }), icon: "list", tone: "teal" },
              canEdit && { href: `/trainings/${id}/evaluate`, title: t("evaluate"), sub: t("evaluateSub"), icon: "star", tone: "amber" },
              { href: `/trainings/${id}/print`, title: t("print"), sub: t("printSub"), icon: "print", tone: "slate" },
              canEdit && { href: `/trainings/${id}?tab=settings`, title: t("details"), sub: t("settingsSub"), icon: "gear", tone: "blue" },
              canEdit && { href: `/trainings/${id}?tab=guide`, title: tgd("boxTitle"), sub: tips.length ? t("guideTips", { count: tips.length }) : `✓ ${tgd("allGood")}`, icon: "book", tone: "teal", badge: tips.length || null },
              canEdit && { href: `/trainings/${id}?tab=copy`, title: t("copy"), sub: t("copySub"), icon: "copy", tone: "violet" },
              { href: `/rides/training/${id}`, title: ttg("rides"), icon: "groups", tone: "slate" },
            ]}
          />
          <OfflineReady trainingId={id} />
        </>
      )}
      {tab === "guide" && canEdit && (groupFocus ?? []).length > 0 && (
        <section className="card flex flex-col gap-1 border-amber-200 bg-amber-50">
          <h2 className="text-sm font-semibold">{t("groupFocus")}</h2>
          <p className="flex flex-wrap gap-2 text-sm">
            {((groupFocus ?? []) as { code: string; players: number }[]).map((f) => (
              <span key={f.code} className="rounded-full bg-white px-2 py-0.5">
                🎯 {fname(f.code)} <span className="text-xs text-slate-500">({t("forPlayers", { count: f.players })})</span>
              </span>
            ))}
          </p>
          <p className="text-xs text-slate-600">{t("groupFocusHelp")}</p>
        </section>
      )}

      {tab === "guide" && canEdit && (
        <section className="card flex flex-col gap-2 border-sky-200 bg-sky-50">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">📘 {tgd("boxTitle")}</h2>
            <Link href="/guide" className="text-sm text-brand underline">
              {tgd("readGuide")}
            </Link>
          </div>
          {mix && (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-slate-600">{tgd("mixTitle", { period: te(`period.${training.period}`) })}</p>
              {mix.parts.map((p) => (
                <div key={p.part} className="flex items-center gap-2 text-sm">
                  <span className="w-36 shrink-0">{tgd(`mix.${p.part}`)}</span>
                  <span className="relative h-3 flex-1 rounded bg-white">
                    <span className={`absolute inset-y-0 left-0 rounded ${p.off ? "bg-amber-400" : "bg-sky-500"}`} style={{ width: `${Math.min(100, p.actual)}%` }} />
                    <span className="absolute inset-y-[-2px] w-0.5 bg-slate-700" style={{ left: `${p.target}%` }} />
                  </span>
                  <span className={`w-28 shrink-0 text-right text-xs ${p.off ? "font-semibold text-amber-800" : "text-slate-600"}`}>
                    {tgd("mixValue", { actual: p.actual, target: p.target })}
                  </span>
                </div>
              ))}
            </div>
          )}
          {tips.length > 0 ? (
            <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
              {tips.map((tip, i) => (
                <li key={i}>{tgd(`tips.${tip.key}`, tip.values)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">✓ {tgd("allGood")}</p>
          )}
        </section>
      )}

      {tab === "settings" && canEdit && (
        <details className="card" open>
          <summary className="cursor-pointer font-semibold">{t("details")}</summary>
          <form action={updateTraining} className="mt-3 grid gap-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <label className={label}>
              {t("date")}
              <input name="date" type="date" required defaultValue={training.date} className="input" />
            </label>
            <label className={label}>
              {t("startTime")}
              <input name="start_time" type="time" defaultValue={training.start_time?.slice(0, 5) ?? ""} className="input" />
            </label>
            <label className={label}>
              {t("status")}
              <select name="status" defaultValue={training.status} className="input">
                {TRAINING_STATUS.map((s) => (
                  <option key={s} value={s}>
                    {te(`status.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            {training.series_id ? (
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name="status_series" />
                {t("statusSeries")}
              </label>
            ) : (
              <div />
            )}
            {canChooseTrainers ? (
              <TrainingTrainers
                groupId={training.group_id}
                me={{ id: training.trainer_id ?? user!.id, name: t1 }}
                initial={trainerList}
                trainer1={training.trainer_id}
                trainer2={training.co_trainer_id}
                coRates={training.co_trainer_rates}
                labels={{
                  trainer1: t("trainer1"),
                  trainer2: t("trainer2"),
                  none: t("noTrainer2"),
                  scorer: t("scorer"),
                  scorer1: t("scorer1"),
                  scorer2: t("scorer2"),
                  scorerHelp: t("scorerHelp"),
                }}
              />
            ) : (
              <p className="text-sm text-slate-600 sm:col-span-2">{t("trainersLocked")}</p>
            )}
            <TrainingParams themes={themes ?? []} values={training} />
            <button className="btn-primary sm:col-span-2">{t("save")}</button>
          </form>
        </details>
      )}

      {tab === "blocks" && (
      <section className="flex flex-col gap-3">
        <h2 className="section-title">{t("blocks")}</h2>
        {blocks.map((b, bi) => (
          <article key={b.id} id={`block-${b.id}`} className="card flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">
                  {b.name} <span className="text-sm font-normal text-slate-500">· {b.end_min - b.start_min} min</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {b.start_min}′–{b.end_min}′{b.goal ? ` · ${te(`blockGoal.${b.goal}`)}` : ""}
                </p>
                {b.notes && <p className="mt-1 whitespace-pre-line text-sm">{b.notes}</p>}
              </div>
              {canEdit && (
                <div className="flex gap-1">
                  {bi > 0 && (
                    <form action={moveBlock}>
                      {hidden}
                      <input type="hidden" name="block_id" value={b.id} />
                      <input type="hidden" name="dir" value="up" />
                      <button className="btn-secondary px-2 py-1 text-sm" aria-label={t("up")}>
                        ↑
                      </button>
                    </form>
                  )}
                  {bi < blocks.length - 1 && (
                    <form action={moveBlock}>
                      {hidden}
                      <input type="hidden" name="block_id" value={b.id} />
                      <input type="hidden" name="dir" value="down" />
                      <button className="btn-secondary px-2 py-1 text-sm" aria-label={t("down")}>
                        ↓
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {b.exercises.length ? (
              <ul className="flex flex-col gap-2">
                {b.exercises.map((ex) => {
                  const rot = tables > 0 && names.length > 0 && ex.exercise ? rotation(names, tables, round++) : null;
                  return (
                    <li key={ex.id} className="rounded-lg border border-slate-200 p-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          {ex.exercise ? (
                            <Link href={`/exercises/${ex.exercise.id}`}>
                              <CardBadge type={ex.exercise.card_type} label={ex.label} />
                            </Link>
                          ) : null}
                          <div className="text-sm">
                            {ex.exercise ? (
                              <ol className="list-decimal pl-4">
                                {ex.exercise.lines.slice(0, 4).map((l, i) => (
                                  <li key={i}>{l}</li>
                                ))}
                              </ol>
                            ) : (
                              <span className="whitespace-pre-line">{ex.free_text}</span>
                            )}
                          </div>
                        </div>
                        {canEdit && (
                          <form action={removeExercise}>
                            {hidden}
                            <input type="hidden" name="block_id" value={b.id} />
                            <input type="hidden" name="id" value={ex.id} />
                            <button className="text-sm text-red-700 hover:underline">{t("remove")}</button>
                          </form>
                        )}
                      </div>
                      {ex.exercise && (canEdit ? (
                        <form action={setExecution} className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                          {hidden}
                          <input type="hidden" name="block_id" value={b.id} />
                          <input type="hidden" name="id" value={ex.id} />
                          <span className="text-slate-500">{tgd("execution")}:</span>
                          <select name="execution_form" defaultValue={ex.execution_form ?? ""} aria-label={tgd("execution")} className="input px-1 py-0.5 text-xs">
                            <option value="">—</option>
                            {EXECUTION_FORMS.map((f) => (
                              <option key={f} value={f}>
                                {tgd(`form.${f}`)}
                              </option>
                            ))}
                          </select>
                          <input
                            name="execution_count"
                            type="number"
                            min={1}
                            max={50}
                            defaultValue={ex.execution_count ?? ""}
                            aria-label={tgd("contacts")}
                            placeholder={tgd("contacts")}
                            className="input w-20 px-1 py-0.5 text-xs"
                          />
                          <button className="text-brand hover:underline">{t("save")}</button>
                        </form>
                      ) : ex.execution ? (
                        <p className="mt-1 text-xs text-slate-600">
                          {tgd("execution")}: <span className="font-semibold">{ex.execution}</span>
                        </p>
                      ) : null)}
                      {rot && (
                        <p className="mt-1 text-xs text-slate-500">
                          {rot.perTable.map((pair, i) => `${t("table", { n: i + 1 })}: ${pair.join(" – ")}`).join(" · ")}
                          {rot.waiting.length ? ` · ${t("waiting")}: ${rot.waiting.join(", ")}` : ""}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t("noExercises")}</p>
            )}

            {canEdit && (
              <div className="flex flex-col gap-2">
                {pick === b.id ? (
                  <div className="flex flex-col gap-2 rounded-lg bg-slate-50 p-2">
                    <form method="get" action={`/trainings/${id}#block-${b.id}`} className="flex flex-wrap gap-2">
                      <input type="hidden" name="pick" value={b.id} />
                      <input type="hidden" name="tab" value="blocks" />
                      <input name="q" defaultValue={q} placeholder={t("search")} aria-label={t("search")} className="input flex-1" />
                      <select name="type" defaultValue={type} aria-label={t("pickExercise")} className="input">
                        <option value="">—</option>
                        {CARD_TYPES.map((c) => (
                          <option key={c} value={c}>
                            {tc(`cardType.${c}`)}
                          </option>
                        ))}
                      </select>
                      <button className="btn-secondary">{t("search")}</button>
                      <Link href={`/trainings/${id}?tab=blocks#block-${b.id}`} className="self-center text-sm text-slate-600 underline">
                        {t("closePicker")}
                      </Link>
                    </form>
                    <p className="text-xs text-slate-500">{t("searchHelp")}</p>
                    {!q && !type && suggestions.length > 0 && (
                      <div className="flex flex-col gap-1">
                        <h4 className="text-sm font-semibold">{t("suggestedForGroup")}</h4>
                        <ul className="flex flex-col divide-y divide-slate-200">
                          {suggestions.map((e) => (
                            <li key={e.exercise_id} className="flex items-center justify-between gap-2 py-1.5">
                              <Link href={`/exercises/${e.exercise_id}`} className="flex items-center gap-2 text-sm hover:text-brand">
                                <CardBadge type={e.card_type} label={exerciseLabel(e)} />
                                <span className="text-slate-600">
                                  {e.focus === "hard_exercise" ? t("easierVariant") : fname(e.focus)}
                                  {e.players > 1 ? ` · ${t("forPlayers", { count: e.players })}` : ""}
                                </span>
                              </Link>
                              <form action={addExercise}>
                                {hidden}
                                <input type="hidden" name="block_id" value={b.id} />
                                <input type="hidden" name="exercise_id" value={e.exercise_id} />
                                <button className="text-sm text-brand hover:underline">{t("add")}</button>
                              </form>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {(q || type) && !found.length && <p className="text-sm text-slate-600">{t("noResults")}</p>}
                    <ul className="flex flex-col divide-y divide-slate-200">
                      {found.map((e) => (
                        <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                          <span className="flex items-center gap-2 text-sm">
                            <CardBadge type={e.card_type} label={exerciseLabel(e)} />
                            <span className="line-clamp-2">{e.title ?? e.ball_paths_text ?? e.instruction}</span>
                          </span>
                          <form action={addExercise}>
                            {hidden}
                            <input type="hidden" name="block_id" value={b.id} />
                            <input type="hidden" name="exercise_id" value={e.id} />
                            <button className="text-sm text-brand hover:underline">{t("add")}</button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <Link href={`/trainings/${id}?tab=blocks&pick=${b.id}#block-${b.id}`} className="text-sm text-brand underline">
                    + {t("pickExercise")}
                  </Link>
                )}
                <form action={addExercise} className="flex gap-2">
                  {hidden}
                  <input type="hidden" name="block_id" value={b.id} />
                  <input name="free_text" placeholder={t("freeText")} aria-label={t("freeText")} className="input min-w-0 flex-1" />
                  <button className="btn-secondary">{t("add")}</button>
                </form>
                <details className="text-sm">
                  <summary className="cursor-pointer text-slate-600">{t("details")}</summary>
                  <form action={updateBlock} className="mt-2 grid gap-2 grid-cols-1 sm:grid-cols-3">
                    {hidden}
                    <input type="hidden" name="block_id" value={b.id} />
                    <label className={label}>
                      {t("blockName")}
                      <input name="name" required defaultValue={b.name} className="input" />
                    </label>
                    <label className={label}>
                      {t("minutes")}
                      <input name="minutes" type="number" min={1} max={180} required defaultValue={b.end_min - b.start_min} className="input" />
                    </label>
                    <label className={label}>
                      {t("goal")}
                      <select name="goal" defaultValue={b.goal ?? ""} className="input">
                        <option value="">{t("none")}</option>
                        {BLOCK_GOALS.map((g) => (
                          <option key={g} value={g}>
                            {te(`blockGoal.${g}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={`${label} sm:col-span-3`}>
                      {t("notes")}
                      <textarea name="notes" rows={2} defaultValue={b.notes ?? ""} className="input" />
                    </label>
                    <button className="btn-primary sm:col-span-3">{t("save")}</button>
                  </form>
                  <form action={deleteBlock} data-confirm className="mt-2">
                    {hidden}
                    <input type="hidden" name="block_id" value={b.id} />
                    <button className="text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                </details>
              </div>
            )}
          </article>
        ))}

        {canEdit && (
          <form action={addBlock} className="card grid gap-2 grid-cols-1 sm:grid-cols-4">
            {hidden}
            <input name="name" required placeholder={t("blockName")} aria-label={t("blockName")} className="input sm:col-span-2" />
            <input name="minutes" type="number" min={1} max={180} defaultValue={10} aria-label={t("minutes")} className="input" />
            <select name="goal" defaultValue="" aria-label={t("goal")} className="input">
              <option value="">{t("goal")}</option>
              {BLOCK_GOALS.map((g) => (
                <option key={g} value={g}>
                  {te(`blockGoal.${g}`)}
                </option>
              ))}
            </select>
            <button className="btn-secondary sm:col-span-4">{t("addBlock")}</button>
          </form>
        )}
      </section>

      )}

      {tab === "blocks" && tables > 0 && names.length > 0 && <p className="text-xs text-slate-500">{t("rotationHelp")}</p>}

      {tab === "copy" && canEdit && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("copy")}</h2>
          <p className="text-sm text-slate-600">{t("copyHelp")}</p>
          <form action={copyTraining} className="grid gap-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <label className={label}>
              {t("firstDate")}
              <input name="date" type="date" required className="input" />
            </label>
            <RecurrencePicker
              groupId={training.group_id}
              holidays={await loadHolidays(supabase, locale)}
              defaultUntil={await seriesDefaultUntil(supabase)}
              labels={await recurrenceLabels()}
              locale={locale}
            />
            <button className="btn-secondary self-start sm:col-span-2 sm:justify-self-start">{t("copyButton")}</button>
          </form>
          <form action={saveAsTemplate} className="flex flex-wrap items-end gap-2">
            {hidden}
            <label className={`${label} flex-1`}>
              {t("templateName")}
              <input name="name" required className="input" />
            </label>
            <button className="btn-secondary">{t("saveTemplate")}</button>
          </form>
          <details className="text-sm">
            <summary className="cursor-pointer text-red-700">{t("delete")}</summary>
            <form action={deleteTraining} className="mt-2 flex items-center gap-2">
              {hidden}
              <span className="text-slate-600">{t("deleteConfirm")}</span>
              <button className="rounded-lg bg-red-700 px-3 py-1 font-semibold text-white">{t("deleteYes")}</button>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
