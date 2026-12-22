"use client";

import { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { enqueue, send, tryAgainLater } from "@/lib/offline-queue";
import { CARD_COLORS } from "@/lib/exercises";

// "Na de training", the quick way (Nico, 2026-12-04): every tap is saved on its own.
// Per exercise one score for the group; only players who stand out get their own score,
// with an external note (player and parents) and an internal note (trainers and TD).

export type EvalPlayer = { id: string; name: string; status: string; reported: string | null };
export type EvalPlayerScore = { stars: number; fromGroup: boolean; note: string; internal: string };
export type EvalExercise = {
  id: string;
  label: string;
  cardType: string;
  title: string;
  block: string;
  stars: number | null;
  difficulty: string | null;
  remark: string;
  players: Record<string, EvalPlayerScore>;
};
export type EvalData = {
  trainingId: string;
  date: string;
  players: EvalPlayer[];
  exercises: EvalExercise[];
  aspects: Record<string, Record<string, number>>;
  evalGood: string;
  evalNext: string;
  given: boolean;
};

const STATUSES = ["present", "late", "absent", "excused", "injured"] as const;
const ASPECTS = ["physical", "mental", "behaviour"] as const;
const DIFFICULTY = ["too_easy", "ok", "too_hard"] as const;
const PRESENT = ["present", "late"];
type SaveState = "idle" | "saving" | "saved" | "offline" | "error";

function ScoreButtons({
  value,
  onPick,
  label,
  muted,
}: {
  value: number | null;
  onPick: (n: number) => void;
  label: string;
  muted?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-5 gap-1.5">
      {[1, 2, 3, 4, 5].map((n) => {
        const on = value === n;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={on}
            aria-label={`${label}: ${n}`}
            onClick={() => onPick(n)}
            className={`h-11 rounded-xl border text-lg font-bold transition-colors ${
              on ? (muted ? "border-slate-400 bg-slate-200 text-ink" : "border-brand bg-brand text-white") : "border-slate-200 bg-white text-ink hover:border-brand/50"
            }`}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

function NoteField({ label, help, value, onSave, disabled }: { label: string; help: string; value: string; onSave: (v: string) => void; disabled?: boolean }) {
  const [text, setText] = useState(value);
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <span>
        {label} <span className="font-normal text-slate-500">· {help}</span>
      </span>
      <textarea
        rows={2}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== value && onSave(text)}
        className="input text-sm disabled:bg-slate-50"
      />
    </label>
  );
}

export function EvaluateBoard({ data, canRate = true }: { data: EvalData; canRate?: boolean }) {
  const t = useTranslations("evaluate");
  const [players, setPlayers] = useState(data.players);
  const [exercises, setExercises] = useState(data.exercises);
  const [aspects, setAspects] = useState(data.aspects);
  const [given, setGiven] = useState(data.given);
  const [open, setOpen] = useState<string | null>(null); // "<exercise>:<player>"
  const [openAspect, setOpenAspect] = useState<string | null>(null);
  const [remarkOpen, setRemarkOpen] = useState<Record<string, boolean>>({});
  const [state, setState] = useState<SaveState>("idle");
  const chain = useRef<Promise<void>>(Promise.resolve());
  const evalRef = useRef({ eval_good: data.evalGood, eval_next: data.evalNext });

  // Saves run one after the other, so a quick second tap never overtakes the first.
  const save = useCallback(
    (kind: string, fields: Record<string, string>) => {
      const entries: [string, string][] = [["training_id", data.trainingId], ...Object.entries(fields)];
      setState("saving");
      chain.current = chain.current.then(async () => {
        try {
          if (!navigator.onLine) throw new Error("offline");
          const res = await send(kind, entries);
          if (tryAgainLater(res.status)) throw new Error("offline");
          setState(res.ok ? "saved" : "error");
        } catch {
          enqueue({ kind, entries, path: location.pathname });
          setState("offline");
        }
      });
    },
    [data.trainingId],
  );

  const presentIds = new Set(players.filter((p) => PRESENT.includes(p.status)).map((p) => p.id));
  const present = players.filter((p) => presentIds.has(p.id));

  const setStatus = (player: string, status: string) => {
    setPlayers((ps) => ps.map((p) => (p.id === player ? { ...p, status } : p)));
    // Mirror the group scores the server keeps in line.
    setExercises((xs) =>
      xs.map((x) => {
        const own = x.players[player];
        if (own && !own.fromGroup) return x;
        const copy = { ...x.players };
        if (PRESENT.includes(status) && x.stars) copy[player] = { stars: x.stars, fromGroup: true, note: own?.note ?? "", internal: own?.internal ?? "" };
        else if (own) delete copy[player];
        return { ...x, players: copy };
      }),
    );
    save("attendanceOne", { player_id: player, status });
  };

  const setGroup = (ex: string, fields: { stars?: number; difficulty?: string; remark?: string }) => {
    setExercises((xs) =>
      xs.map((x) => {
        if (x.id !== ex) return x;
        const next = { ...x, ...fields };
        if (fields.stars !== undefined) {
          const copy = { ...x.players };
          for (const p of presentIds) {
            const own = copy[p];
            if (!own || own.fromGroup) copy[p] = { stars: fields.stars, fromGroup: true, note: own?.note ?? "", internal: own?.internal ?? "" };
          }
          next.players = copy;
        }
        return next;
      }),
    );
    save("groupScore", { training_exercise_id: ex, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v ?? "")])) });
  };

  const setPlayer = (ex: string, player: string, fields: { stars?: number | null; note?: string; internal?: string }) => {
    setExercises((xs) =>
      xs.map((x) => {
        if (x.id !== ex) return x;
        const old = x.players[player] ?? { stars: x.stars ?? 0, fromGroup: true, note: "", internal: "" };
        const next = { ...old };
        if (fields.stars !== undefined) {
          next.fromGroup = fields.stars === null;
          next.stars = fields.stars ?? x.stars ?? 0;
        }
        if (fields.note !== undefined) next.note = fields.note;
        if (fields.internal !== undefined) next.internal = fields.internal;
        return { ...x, players: { ...x.players, [player]: next } };
      }),
    );
    const out: Record<string, string> = { training_exercise_id: ex, player_id: player };
    if (fields.stars !== undefined) out.stars = fields.stars ? String(fields.stars) : "";
    if (fields.note !== undefined) out.note = fields.note;
    if (fields.internal !== undefined) out.note_internal = fields.internal;
    save("playerScore", out);
  };

  const setAspect = (player: string, aspect: string, stars: number | null) => {
    setAspects((a) => {
      const row = { ...(a[player] ?? {}) };
      if (stars) row[aspect] = stars;
      else delete row[aspect];
      return { ...a, [player]: row };
    });
    save("aspectOne", { player_id: player, aspect, stars: stars ? String(stars) : "", date: data.date });
  };

  const stateText = { idle: "", saving: t("saving"), saved: t("savedAuto"), offline: t("savedOffline"), error: t("saveError") }[state];

  return (
    <div className="flex flex-col gap-4 pb-16">
      <section id="attendance" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("attendance")}</h2>
        {!players.length ? (
          <p className="text-sm text-slate-600">{t("noPlayers")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100">
            {players.map((p) => {
              const here = PRESENT.includes(p.status);
              return (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="font-medium">{p.name}</span>
                    {p.reported && <span className="ml-1 text-xs text-amber-700">· {t("reported", { reason: t(`reason.${p.reported}`) })}</span>}
                  </span>
                  <select
                    value={p.status}
                    onChange={(e) => setStatus(p.id, e.target.value)}
                    aria-label={`${t("attendance")}: ${p.name}`}
                    className={`input h-11 w-40 py-1 text-sm font-semibold ${here ? "border-brand/40 bg-teal-50 text-brand" : "border-red-200 bg-red-50 text-red-800"}`}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`status.${s}`)}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {canRate &&
        exercises.map((x) => {
        const openPlayer = open?.startsWith(`${x.id}:`) ? open.slice(x.id.length + 1) : null;
        const op = openPlayer ? players.find((p) => p.id === openPlayer) : null;
        const opScore = openPlayer ? x.players[openPlayer] : undefined;
        return (
          <section key={x.id} id={`ex-${x.id}`} className="card flex flex-col gap-3">
            <h2 className="flex items-center gap-2 font-semibold">
              <span className={`inline-flex min-w-12 justify-center rounded-md px-2 py-1 text-sm font-bold ${CARD_COLORS[x.cardType] ?? ""}`}>{x.label}</span>
              <span className="min-w-0 truncate">{x.title}</span>
            </h2>
            <p className="-mt-2 text-xs text-slate-500">{x.block}</p>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">{t("groupScore")}</span>
              <ScoreButtons value={x.stars} label={t("groupScore")} onPick={(n) => setGroup(x.id, { stars: n })} />
              <span className="text-xs text-slate-500">{t("groupScoreHelp")}</span>
            </div>

            <div role="group" aria-label={t("difficulty")} className="grid grid-cols-3 gap-1.5">
              {DIFFICULTY.map((d) => {
                const on = x.difficulty === d;
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setGroup(x.id, { difficulty: on ? "" : d })}
                    className={`h-11 rounded-xl border text-sm font-semibold ${on ? "border-ink bg-ink text-white" : "border-slate-200 bg-white text-ink"}`}
                  >
                    {t(`difficultyValue.${d}`)}
                  </button>
                );
              })}
            </div>

            {remarkOpen[x.id] || x.remark ? (
              <NoteField label={t("remark")} help={t("noteInternalHelp")} value={x.remark} onSave={(v) => setGroup(x.id, { remark: v })} />
            ) : (
              <button type="button" onClick={() => setRemarkOpen((r) => ({ ...r, [x.id]: true }))} className="self-start text-sm font-semibold text-brand hover:underline">
                {t("addRemark")}
              </button>
            )}

            <div className="flex flex-col gap-2 border-t border-slate-100 pt-3">
              <span className="text-sm font-semibold">{t("players")}</span>
              {!present.length ? (
                <p className="text-xs text-slate-500">{t("notPresent")}</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {present.map((p) => {
                    const s = x.players[p.id];
                    const own = s && !s.fromGroup;
                    const tone = own ? (s.stars >= (x.stars ?? 3) ? "border-brand bg-teal-50" : "border-orange-600 bg-orange-50") : "border-slate-200 bg-white";
                    const hasNote = !!(s?.note || s?.internal);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-expanded={openPlayer === p.id}
                        onClick={() => setOpen(openPlayer === p.id ? null : `${x.id}:${p.id}`)}
                        className={`flex min-h-14 flex-col items-start justify-center rounded-2xl border-2 px-3 py-1.5 text-left ${tone} ${openPlayer === p.id ? "ring-2 ring-brand/40" : ""}`}
                      >
                        <span className="w-full truncate text-sm font-bold text-ink">{p.name}</span>
                        <span className={`text-xs font-semibold ${own ? (s.stars >= (x.stars ?? 3) ? "text-brand" : "text-orange-700") : "text-slate-500"}`}>
                          {s ? (own ? `${s.stars} ★` : `${s.stars} · ${t("fromGroup")}`) : "–"}
                          {hasNote ? " · ✎" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {op && (
                <div className="flex flex-col gap-3 rounded-2xl bg-slate-50 p-3">
                  <div className="flex items-center justify-between">
                    <strong>{op.name}</strong>
                    <button type="button" onClick={() => setOpen(null)} className="text-sm font-semibold text-brand hover:underline">
                      {t("close")}
                    </button>
                  </div>
                  <span className="text-sm font-semibold">{t("ownScore")}</span>
                  <ScoreButtons
                    value={opScore && !opScore.fromGroup ? opScore.stars : null}
                    label={`${t("ownScore")} ${op.name}`}
                    onPick={(n) => setPlayer(x.id, op.id, { stars: n })}
                  />
                  {opScore && !opScore.fromGroup && (
                    <button type="button" onClick={() => setPlayer(x.id, op.id, { stars: null })} className="self-start text-sm font-semibold text-brand hover:underline">
                      {t("sameAsGroup")}
                      {x.stars ? ` (${x.stars})` : ""}
                    </button>
                  )}
                  <NoteField
                    key={`${x.id}:${op.id}:ext`}
                    label={t("noteExternal")}
                    help={t("noteExternalHelp")}
                    value={opScore?.note ?? ""}
                    disabled={!opScore}
                    onSave={(v) => setPlayer(x.id, op.id, { note: v })}
                  />
                  <NoteField
                    key={`${x.id}:${op.id}:int`}
                    label={t("noteInternal")}
                    help={t("noteInternalHelp")}
                    value={opScore?.internal ?? ""}
                    onSave={(v) => setPlayer(x.id, op.id, { internal: v })}
                  />
                  {!opScore && <p className="text-xs text-slate-500">{t("noScoreYet")}</p>}
                </div>
              )}
            </div>
          </section>
        );
      })}

      {canRate && (
        <section id="aspects" className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("aspects")}</h2>
          <p className="-mt-1 text-xs text-slate-500">{t("aspectsTap")}</p>
          {!present.length ? (
            <p className="text-xs text-slate-500">{t("notPresent")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-slate-100">
              {present.map((p) => {
                const row = aspects[p.id] ?? {};
                const isOpen = openAspect === p.id;
                return (
                  <li key={p.id} className="flex flex-col gap-2 py-2">
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpenAspect(isOpen ? null : p.id)} className="flex min-h-11 items-center justify-between gap-2 text-left">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-xs text-slate-500">
                        {ASPECTS.filter((a) => row[a]).map((a) => `${t(`aspect.${a}`)} ${row[a]}`).join(" · ") || "–"}
                      </span>
                    </button>
                    {isOpen &&
                      ASPECTS.map((a) => (
                        <div key={a} className="flex flex-col gap-1">
                          <span className="flex items-center justify-between text-sm">
                            {t(`aspect.${a}`)}
                            {row[a] ? (
                              <button type="button" onClick={() => setAspect(p.id, a, null)} className="text-xs text-slate-500 hover:underline">
                                {t("clear")}
                              </button>
                            ) : null}
                          </span>
                          <ScoreButtons value={row[a] ?? null} label={`${t(`aspect.${a}`)} ${p.name}`} onPick={(n) => setAspect(p.id, a, n)} />
                        </div>
                      ))}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section id="evaluation" className="card flex flex-col gap-3">
        <h2 className="font-semibold">{t("evaluation")}</h2>
        <EvaluationFields data={data} valueRef={evalRef} onSave={(good, next) => save("evaluation", { eval_good: good, eval_next: next })} />
        <button
          type="button"
          disabled={given}
          onClick={() => {
            setGiven(true);
            save("evaluation", { ...evalRef.current, given: "on" });
          }}
          className="btn-primary self-start"
        >
          {given ? `✓ ${t("finished")}` : t("finish")}
        </button>
      </section>

      {stateText && (
        <div role="status" className="fixed inset-x-4 bottom-20 z-20 mx-auto max-w-md md:bottom-4">
          <p className={`rounded-xl px-3 py-2 text-center text-sm font-semibold shadow ${state === "offline" || state === "error" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
            {stateText}
          </p>
        </div>
      )}
    </div>
  );
}

function EvaluationFields({
  data,
  valueRef,
  onSave,
}: {
  data: EvalData;
  valueRef: { current: { eval_good: string; eval_next: string } };
  onSave: (good: string, next: string) => void;
}) {
  const t = useTranslations("evaluate");
  const [good, setGood] = useState(data.evalGood);
  const [next, setNext] = useState(data.evalNext);
  const saved = useRef({ good: data.evalGood, next: data.evalNext });
  const blur = () => {
    if (good === saved.current.good && next === saved.current.next) return;
    saved.current = { good, next };
    onSave(good, next);
  };
  return (
    <>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("evalGood")}
        <textarea name="eval_good" rows={2} value={good} onChange={(e) => {
            setGood(e.target.value);
            valueRef.current = { eval_good: e.target.value, eval_next: next };
          }} onBlur={blur} className="input" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("evalNext")}
        <textarea name="eval_next" rows={2} value={next} onChange={(e) => {
            setNext(e.target.value);
            valueRef.current = { eval_good: good, eval_next: e.target.value };
          }} onBlur={blur} className="input" />
      </label>
    </>
  );
}
