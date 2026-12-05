import Link from "next/link";
import { StarInput } from "@/components/star-input";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { OpponentPicker } from "@/components/opponent-picker";
import { countryOptions, flag } from "@/lib/countries";
import { pickerTexts } from "@/lib/opponent-texts";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { InternalNoteField, NoteKindChoice } from "@/components/visibility-ticks";
import { MATCH_RATING_ASPECTS } from "@/lib/matches";
import { exerciseLabel } from "@/lib/exercises";
import { addMatchNote, addTagGoal, deleteMatch, deleteMatchNote, saveMatchRatings, updateMatch } from "../../../actions";
import { strokeStats } from "@/lib/tags";
import { BoardView } from "@/components/tactic-board";
import { emptyBoard, parseBoard } from "@/lib/board";

type Rating = {
  coach_id: string;
  aspect: string;
  stars: number;
  note: string | null;
  show_player: boolean;
  show_parents: boolean;
  profile: { full_name: string | null } | null;
};
type Note = {
  id: string;
  kind: "good" | "work_point";
  text: string;
  show_player: boolean;
  show_parents: boolean;
  exercise: { id: string; number: number | null; variant: string | null; title: string | null } | null;
};

function Stars({ name, value }: { name: string; value?: number | null }) {
  return <StarInput name={name} value={value} />;
}

// Coach's view of one match: result, stars per aspect, what went well and work points.
export default async function MatchPage({ params, searchParams }: PageProps<"/matches/[id]/m/[match]">) {
  const { id, match: matchId } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("matches");
  const tv = await getTranslations("visibility");
  const te = await getTranslations("evaluate");
  const tt = await getTranslations("trainings");
  const { supabase, user } = await requireUser();
  const { data: match } = await supabase
    .from("match")
    .select("id, event_id, player_id, opponent_name, opponent_ranking, opponent_member, opponent_id, opponent(country, club, ranking_be), sets, set_score, serie, won, tabt_position, tabt_key, player(first_name, last_name), event(name)")
    .eq("id", matchId)
    .eq("event_id", id)
    .maybeSingle();
  if (!match) notFound();
  const [{ data: canEdit }, { data: ratings }, { data: notes }, { data: staffNotes }] = await Promise.all([
    supabase.rpc("can_edit_event", { p_event: id }),
    supabase.from("match_rating").select("coach_id, aspect, stars, note, show_player, show_parents, profile(full_name)").eq("match_id", matchId),
    supabase.from("match_note").select("id, kind, text, show_player, show_parents, exercise(id, number, variant, title)").eq("match_id", matchId),
    supabase.from("staff_note").select("created_by, text, profile:created_by(full_name)").eq("match_id", matchId),
  ]);
  const internalNotes = (staffNotes ?? []) as unknown as { created_by: string; text: string; profile: { full_name: string | null } | null }[];
  const myInternal = internalNotes.find((n) => n.created_by === user!.id)?.text ?? "";
  const { data: canRate } = await supabase.rpc("can_comment_match", { p_match: matchId });
  const canChange = !!canEdit && !!canRate && match.tabt_position == null && match.tabt_key == null;
  const { data: exercises } = canRate
    ? await supabase.from("exercise").select("id, number, variant, title").order("number", { nullsFirst: false }).order("variant").limit(500)
    : { data: [] };
  const tg = await getTranslations("tags");
  const [{ data: tagRows }, { data: history }] = await Promise.all([
    supabase.from("match_point").select("stroke, outcome").eq("match_id", matchId),
    supabase.rpc("player_tag_stats", { p_player: match.player_id, p_last: 3 }),
  ]);
  const { data: boardRows } = await supabase
    .from("tactic_board")
    .select("id, title, data, show_player")
    .eq("match_id", matchId)
    .order("created_at");
  const tb = await getTranslations("tactics");
  const tagStats = strokeStats((tagRows ?? []) as { stroke: "other"; outcome: "won" }[]);
  const recurring = new Set(((history ?? []) as { stroke: string; work_point: boolean; matches: number }[]).filter((h) => h.work_point && h.matches > 1).map((h) => h.stroke));
  const tagFocus = tagStats.filter((s) => s.work_point).slice(0, 3);
  const tagExercises = await Promise.all(
    tagFocus.map(async (f) => {
      const { data } = await supabase.rpc("exercises_for_stroke", { p_stroke: f.stroke, p_limit: 3 });
      return (data ?? []) as { exercise_id: string; number: number | null; variant: string | null; title: string | null }[];
    }),
  );
  const all = (ratings ?? []) as unknown as Rating[];
  const mine = new Map(all.filter((r) => r.coach_id === user!.id).map((r) => [r.aspect, r]));
  const others = all.filter((r) => r.coach_id !== user!.id || !canRate);
  const noteList = (notes ?? []) as unknown as Note[];
  const player = match.player as unknown as { first_name: string; last_name: string } | null;
  const event = match.event as unknown as { name: string } | null;
  const hidden = (
    <>
      <input type="hidden" name="event_id" value={id} />
      <input type="hidden" name="match_id" value={matchId} />
    </>
  );
  const label = "flex flex-col gap-1 text-sm font-medium";
  const opp = match.opponent as unknown as { country: string; club: string | null; ranking_be: string | null } | null;
  const locale = await getLocale();
  const tp = await getTranslations("opponents");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/matches/${id}`} className="text-sm text-brand hover:underline">
          ← {event?.name}
        </Link>
        <h1 className="page-title">
          {player?.first_name} {player?.last_name} {t("vs")} {opp ? `${flag(opp.country)} ` : ""}
          {match.opponent_name || t("unknownOpponent")}
        </h1>
        <p className="text-slate-600">
          {match.won == null ? "" : match.won ? `✅ ${t("won")}` : `❌ ${t("lost")}`}
          {match.sets?.length ? ` · ${match.sets.join("  ")}` : match.set_score ? ` · ${match.set_score}` : ""}{match.serie ? ` · ${match.serie}` : ""}
          {match.opponent_ranking ? ` · ${t("opponentRanking")}: ${match.opponent_ranking}` : ""}
          {opp?.ranking_be ? ` (≈ ${opp.ranking_be})` : ""}
          {opp?.club ? ` · ${opp.club}` : ""}
        </p>
        {match.opponent_member && (
          <Link href={`/players/${match.player_id}/h2h/${encodeURIComponent(match.opponent_member)}`} className="text-sm font-semibold text-brand hover:underline">
            {tp("h2hLink")} →
          </Link>
        )}
      </div>
      <Flash msg={msg} />

      <section id="tags" className="card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{tg("analysisTitle")}</h2>
          {canRate && (
            <Link href={`/matches/${id}/m/${matchId}/tag`} className="btn-primary text-sm">
              {tagRows?.length ? tg("continueTagging") : tg("startTagging")}
            </Link>
          )}
        </div>
        {!tagRows?.length ? (
          <p className="text-sm text-slate-600">{canRate ? tg("emptyStaff") : tg("empty")}</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">{tg("pointsTagged", { n: tagRows.length })}</p>
            <div className="flex flex-col gap-1.5">
              {tagStats.map((s) => (
                <div key={s.stroke} className="grid grid-cols-[7.5rem_1fr_3.5rem] items-center gap-2 text-sm">
                  <span>{tg(`stroke.${s.stroke}`)}</span>
                  <span className="h-2.5 overflow-hidden rounded bg-slate-100">
                    <span className={`block h-full ${s.work_point ? "bg-orange-500" : "bg-slate-400"}`} style={{ width: `${Math.round((s.errors / s.played) * 100)}%` }} />
                  </span>
                  <span className="text-right tabular-nums">
                    {s.errors}/{s.played}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">{tg("ruleHelp")}</p>
            {tagFocus.length === 0 ? (
              <p className="text-sm">{tg("noWorkPoints")}</p>
            ) : (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">{tg("workPoints")}</h3>
                {tagFocus.map((f, i) => (
                  <div key={f.stroke} className="rounded-xl bg-orange-50 p-3 ring-1 ring-orange-200">
                    <p className="font-semibold">
                      {i + 1}. {tg(`stroke.${f.stroke}`)}
                    </p>
                    <p className="text-sm">
                      {tg("errorsOf", { errors: f.errors, played: f.played })}
                      {recurring.has(f.stroke) ? ` ${tg("recurring")}` : ""}
                    </p>
                    {tagExercises[i].length > 0 && (
                      <ul className="mt-1 flex flex-wrap gap-1.5 text-sm">
                        {tagExercises[i].map((e) => (
                          <li key={e.exercise_id}>
                            <Link href={`/exercises/${e.exercise_id}`} className="chip">
                              {exerciseLabel(e)}
                              {e.number != null && e.title ? ` · ${e.title}` : ""}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    {canRate && (
                      <form action={addTagGoal} className="mt-2">
                        {hidden}
                        <input type="hidden" name="player_id" value={match.player_id} />
                        <input type="hidden" name="title" value={tg("goalTitle", { stroke: tg(`stroke.${f.stroke}`) })} />
                        <input type="hidden" name="note" value={tg("goalNote", { errors: f.errors, played: f.played, opponent: match.opponent_name ?? "" })} />
                        {tagExercises[i].map((e) => (
                          <input key={e.exercise_id} type="hidden" name="exercise_id" value={e.exercise_id} />
                        ))}
                        <button className="btn-secondary text-sm">{tg("asGoal")}</button>
                      </form>
                    )}
                  </div>
                ))}
                <p className="text-xs text-slate-500">{tg("builderHelp")}</p>
              </div>
            )}
          </>
        )}
      </section>

      {(canRate || (boardRows ?? []).length > 0) && (
        <section id="boards" className="card flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{tb("matchTitle")}</h2>
            {canRate && (
              <Link href={`/tactics/new?match=${matchId}`} className="btn-primary text-sm">
                ＋ {tb("new")}
              </Link>
            )}
          </div>
          {!(boardRows ?? []).length ? (
            <p className="text-sm text-slate-600">{tb("matchEmpty")}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(boardRows ?? []).map((b) => (
                <li key={b.id}>
                  <Link href={`/tactics/${b.id}`} className="flex flex-col gap-1 rounded-xl p-1 ring-1 ring-slate-200">
                    <BoardView data={parseBoard(b.data) ?? emptyBoard()} className="aspect-[4/3] w-full rounded-lg" />
                    <span className="truncate px-1 text-sm font-semibold">
                      {canRate && !b.show_player && <span title={tv("trainersOnly")}>🔒 </span>}
                      {b.title || tb("untitled")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section id="ratings" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("ratings")}</h2>
        {canRate ? (
          <form action={saveMatchRatings} className="flex flex-col gap-2">
            {hidden}
            <input type="hidden" name="player_id" value={match.player_id} />
            <ul className="flex flex-col divide-y divide-slate-100">
              {MATCH_RATING_ASPECTS.map((a) => (
                <li key={a} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-28 text-sm font-medium">{t(`aspect.${a}`)}</span>
                  <Stars name={`stars_${a}`} value={mine.get(a)?.stars} />
                  <input
                    name={`note_${a}`}
                    defaultValue={mine.get(a)?.note ?? ""}
                    placeholder={te("noteExternal")}
                    aria-label={`${te("noteExternal")} · ${te("noteExternalHelp")}`}
                    className="input min-w-40 flex-1 py-1 text-sm"
                  />
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">{te("noteExternal")}: {te("noteExternalHelp")}</p>
            <InternalNoteField value={myInternal} />
            <button className="btn-primary self-start">{tt("save")}</button>
          </form>
        ) : null}
        {others.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {others.map((r) => (
              <li key={`${r.coach_id}:${r.aspect}`}>
                <span className="font-medium">{t(`aspect.${r.aspect}`)}</span> <span className="text-amber-600">{"★".repeat(r.stars)}</span>
                {r.note ? ` · ${r.note}` : ""}
                <span className="ml-1 text-xs text-slate-500">({r.profile?.full_name ?? t("coach")})</span>
              </li>
            ))}
          </ul>
        )}
        {internalNotes
          .filter((n) => n.created_by !== user!.id)
          .map((n) => (
            <p key={n.created_by} className="text-sm">
              🔒 {n.text} <span className="text-xs text-slate-500">({n.profile?.full_name ?? t("coach")})</span>
            </p>
          ))}
        {!canRate && !others.length && <p className="text-sm text-slate-600">{t("noRatings")}</p>}
      </section>

      <section id="notes" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("notes")}</h2>
        {(["good", "work_point"] as const).map((kind) => {
          const items = noteList.filter((n) => n.kind === kind);
          return (
            <div key={kind} className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold">{t(`noteKind.${kind}`)}</h3>
              {!items.length && <p className="text-sm text-slate-500">–</p>}
              <ul className="flex flex-col gap-1 text-sm">
                {items.map((n) => (
                  <li key={n.id} className="flex items-center justify-between gap-2">
                    <span>
                      {canRate && !n.show_player && !n.show_parents && <span title={tv("trainersOnly")}>🔒 </span>}
                      {n.text}
                      {n.exercise && (
                        <Link href={`/exercises/${n.exercise.id}`} className="ml-1 text-brand hover:underline">
                          → {t("exercise")} {exerciseLabel(n.exercise)}
                        </Link>
                      )}
                    </span>
                    {canRate && (
                      <form action={deleteMatchNote}>
                        {hidden}
                        <input type="hidden" name="note_id" value={n.id} />
                        <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {canRate && (
          <form action={addMatchNote} className="grid gap-2 border-t border-slate-100 pt-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <label className={label}>
              {t("noteKindLabel")}
              <select name="kind" defaultValue="work_point" className="input">
                <option value="good">{t("noteKind.good")}</option>
                <option value="work_point">{t("noteKind.work_point")}</option>
              </select>
            </label>
            <label className={label}>
              {t("linkExercise")}
              <select name="exercise_id" defaultValue="" className="input">
                <option value="">–</option>
                {(exercises ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {exerciseLabel(e)}
                    {e.number != null && e.title ? ` · ${e.title}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className={`${label} sm:col-span-2`}>
              {t("noteText")}
              <input name="text" required className="input" />
            </label>
            <div className="sm:col-span-2">
              <NoteKindChoice />
            </div>
            <button className="btn-secondary self-start">{t("addNote")}</button>
          </form>
        )}
      </section>

      {canChange && (
        <details className="card">
          <summary className="cursor-pointer font-semibold">{t("editMatch")}</summary>
          <form action={updateMatch} className="mt-3 grid gap-3 grid-cols-1 sm:grid-cols-2">
            {hidden}
            <OpponentPicker
              texts={pickerTexts(t, tp)}
              countries={countryOptions(locale)}
              initial={{
                key: match.opponent_id ? `X${match.opponent_id}` : match.opponent_member,
                name: match.opponent_name,
                country: opp?.country ?? null,
              }}
            />
            <label className={label}>
              {t("opponentRanking")}
              <input name="opponent_ranking" defaultValue={match.opponent_ranking ?? ""} className="input" />
            </label>
            <label className={label}>
              {t("sets")}
              <input name="sets" defaultValue={(match.sets ?? []).join(" ")} className="input" />
            </label>
            <label className={label}>
              {t("result")}
              <select name="result" defaultValue={match.won == null ? "" : match.won ? "won" : "lost"} className="input">
                <option value="">{t("resultFromSets")}</option>
                <option value="won">{t("won")}</option>
                <option value="lost">{t("lost")}</option>
              </select>
            </label>
            <button className="btn-secondary self-start">{tt("save")}</button>
          </form>
          <form action={deleteMatch} className="mt-4 border-t border-slate-100 pt-3">
            {hidden}
            <button className="btn-secondary text-red-700">{t("deleteMatch")}</button>
          </form>
        </details>
      )}
    </div>
  );
}
