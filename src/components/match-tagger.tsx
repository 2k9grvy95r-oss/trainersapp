"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { saveMatchPoints } from "@/app/(app)/matches/actions";
import {
  OUTCOMES,
  STROKES,
  formatVideoTime,
  isError,
  nextServerIsUs,
  setFinished,
  setScores,
  strokeStats,
  type Outcome,
  type Stroke,
  type TagPoint,
} from "@/lib/tags";

type Status = "idle" | "saving" | "saved" | "error";

const OUTCOME_STYLE: Record<Outcome, string> = {
  won: "bg-emerald-50 text-emerald-800 ring-emerald-300",
  error_net: "bg-red-50 text-red-800 ring-red-300",
  error_out: "bg-red-50 text-red-800 ring-red-300",
  lost: "bg-slate-100 text-slate-700 ring-slate-300",
};

// Tagging one match: live at the table, or while watching a video that stays on this
// device (it is opened from the phone or computer and never uploaded). Per point: the
// last stroke of our player, then what happened. Saved automatically.
export function MatchTagger({
  matchId,
  playerName,
  opponentName,
  initial,
}: {
  matchId: string;
  playerName: string;
  opponentName: string;
  initial: TagPoint[];
}) {
  const t = useTranslations("tags");
  const backupKey = `tags:${matchId}`;
  const [points, setPoints] = useState<TagPoint[]>(initial);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  const [setOverride, setSetOverride] = useState<number | null>(null);
  const [firstServerUs, setFirstServerUs] = useState(true);
  const [status, setStatus] = useState<Status>("idle");
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Unsaved tags from an earlier visit (no network at the club) come back first.
  const restore = () => {
    try {
      const raw = localStorage.getItem(backupKey);
      if (raw) {
        const saved = JSON.parse(raw) as { points: TagPoint[]; firstServerUs?: boolean; unsaved?: boolean };
        if (typeof saved.firstServerUs === "boolean") setFirstServerUs(saved.firstServerUs);
        if (saved.unsaved && Array.isArray(saved.points) && saved.points.length) {
          setPoints(saved.points);
          dirty.current = true;
          setStatus("error");
        }
      }
    } catch {
      // private mode: no backup
    }
  };

  useEffect(() => {
    const id = setTimeout(() => restore(), 0);
    return () => clearTimeout(id);
  }, [backupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);

  const save = useCallback(
    async (list: TagPoint[]) => {
      setStatus("saving");
      const res = await saveMatchPoints(matchId, list).catch(() => ({ ok: false }));
      if (res.ok) dirty.current = false;
      setStatus(res.ok ? "saved" : "error");
      try {
        localStorage.setItem(backupKey, JSON.stringify({ points: list, firstServerUs, unsaved: !res.ok }));
      } catch {
        // ignore
      }
    },
    [matchId, backupKey, firstServerUs],
  );

  const change = (list: TagPoint[]) => {
    setPoints(list);
    dirty.current = true;
    try {
      localStorage.setItem(backupKey, JSON.stringify({ points: list, firstServerUs, unsaved: true }));
    } catch {
      // ignore
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(list), 900);
  };

  // Do not lose the last taps when the page is closed.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const scores = useMemo(() => setScores(points), [points]);
  const lastSet = points.length ? points[points.length - 1].set_no : 1;
  const autoSet = scores.get(lastSet) && setFinished(scores.get(lastSet)!) ? lastSet + 1 : lastSet;
  const currentSet = Math.min(7, setOverride ?? autoSet);
  const score = scores.get(currentSet) ?? [0, 0];
  const setsWon = [...scores.entries()].filter(([n, s]) => n !== currentSet && setFinished(s));
  const setTally = [setsWon.filter(([, s]) => s[0] > s[1]).length, setsWon.filter(([, s]) => s[1] > s[0]).length];
  const weServe = nextServerIsUs(firstServerUs, currentSet, score);
  const stats = useMemo(() => strokeStats(points), [points]);

  const tag = (outcome: Outcome) => {
    if (!stroke) return;
    const sec = video.current && videoUrl ? video.current.currentTime : null;
    change([...points, { seq: points.length + 1, set_no: currentSet, stroke, outcome, video_sec: sec }]);
    setStroke(null);
    setSetOverride(null);
  };
  const undo = () => {
    if (!points.length) return;
    change(points.slice(0, -1));
  };
  const remove = (seq: number) => change(points.filter((p) => p.seq !== seq).map((p, i) => ({ ...p, seq: i + 1 })));
  const jump = (sec: number | null) => {
    if (sec == null || !video.current) return;
    video.current.currentTime = Math.max(0, sec - 4);
    void video.current.play().catch(() => undefined);
  };
  const toggleServer = () => {
    const next = !firstServerUs;
    setFirstServerUs(next);
    try {
      localStorage.setItem(backupKey, JSON.stringify({ points, firstServerUs: next, unsaved: dirty.current }));
    } catch {
      // ignore
    }
  };

  const btn = "flex min-h-11 items-center justify-center rounded-xl px-2 py-2 text-sm font-semibold ring-1 transition active:scale-95";

  return (
    <div className="flex flex-col gap-3">
      <section className="card flex flex-col gap-2">
        {videoUrl ? (
          <video ref={video} src={videoUrl} controls playsInline className="aspect-video w-full rounded-xl bg-black" />
        ) : (
          <p className="text-sm text-slate-600">{t("noVideo")}</p>
        )}
        <label className="btn-secondary cursor-pointer self-start text-sm">
          {videoUrl ? t("otherVideo") : t("pickVideo")}
          <input
            type="file"
            accept="video/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setVideoUrl(URL.createObjectURL(f));
            }}
          />
        </label>
        <p className="text-xs text-slate-500">{t("videoPrivacy")}</p>
      </section>

      <section className="card flex flex-col gap-3" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button type="button" className="h-9 w-9 rounded-lg ring-1 ring-slate-200" onClick={() => setSetOverride(Math.max(1, currentSet - 1))} aria-label={t("prevSet")}>
              −
            </button>
            <span className="px-1 text-sm font-semibold">{t("set", { n: currentSet })}</span>
            <button type="button" className="h-9 w-9 rounded-lg ring-1 ring-slate-200" onClick={() => setSetOverride(Math.min(7, currentSet + 1))} aria-label={t("nextSet")}>
              +
            </button>
          </div>
          <div className="text-right">
            <div className="text-3xl font-black tabular-nums">
              {score[0]} – {score[1]}
            </div>
            <div className="text-xs text-slate-500">{t("sets", { us: setTally[0], them: setTally[1] })}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {t("serves")}: <b>{weServe ? playerName : opponentName}</b>
          </span>
          {points.length === 0 && (
            <button type="button" className="text-brand hover:underline" onClick={toggleServer}>
              {t("switchServer")}
            </button>
          )}
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold">{t("lastStroke", { player: playerName })}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {STROKES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={stroke === s}
                onClick={() => setStroke(stroke === s ? null : s)}
                className={`${btn} ${stroke === s ? "bg-slate-900 text-white ring-slate-900" : "bg-white ring-slate-200"}`}
              >
                {t(`stroke.${s}`)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold">{t("whatHappened")}</p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {OUTCOMES.map((o) => (
              <button key={o} type="button" disabled={!stroke} onClick={() => tag(o)} className={`${btn} ${OUTCOME_STYLE[o]} disabled:opacity-40`}>
                {t(`outcome.${o}`, { player: playerName })}
              </button>
            ))}
          </div>
          {!stroke && <p className="mt-1 text-xs text-slate-500">{t("pickStrokeFirst")}</p>}
        </div>
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="btn-secondary text-sm" onClick={undo} disabled={!points.length}>
            {t("undo")}
          </button>
          <span className={`text-xs ${status === "error" ? "font-semibold text-red-700" : "text-slate-500"}`}>
            {status === "saving" ? t("saving") : status === "saved" ? t("saved", { n: points.length }) : status === "error" ? t("notSaved") : t("count", { n: points.length })}
            {status === "error" && (
              <button type="button" className="ml-2 text-brand underline" onClick={() => void save(points)}>
                {t("retry")}
              </button>
            )}
          </span>
        </div>
      </section>

      {stats.length > 0 && (
        <section className="card flex flex-col gap-1.5">
          <h2 className="font-semibold">{t("errorsPerStroke")}</h2>
          {stats.map((s) => (
            <div key={s.stroke} className="grid grid-cols-[7.5rem_1fr_3.5rem] items-center gap-2 text-sm">
              <span>{t(`stroke.${s.stroke}`)}</span>
              <span className="h-2.5 overflow-hidden rounded bg-slate-100">
                <span className={`block h-full ${s.work_point ? "bg-orange-500" : "bg-slate-400"}`} style={{ width: `${Math.round((s.errors / s.played) * 100)}%` }} />
              </span>
              <span className="text-right tabular-nums">
                {s.errors}/{s.played}
              </span>
            </div>
          ))}
          <p className="text-xs text-slate-500">{t("ruleHelp")}</p>
        </section>
      )}

      {points.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer font-semibold">{t("allPoints", { n: points.length })}</summary>
          <ol className="mt-2 flex flex-col divide-y divide-slate-100 text-sm">
            {[...points].reverse().map((p) => (
              <li key={p.seq} className="flex items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-slate-500">#{p.seq} · {t("setShort", { n: p.set_no })} · </span>
                  {t(`stroke.${p.stroke}`)} ·{" "}
                  <span className={isError(p.outcome) ? "text-red-700" : p.outcome === "won" ? "text-emerald-700" : ""}>{t(`outcome.${p.outcome}`, { player: playerName })}</span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  {p.video_sec != null && videoUrl && (
                    <button type="button" className="text-brand hover:underline" onClick={() => jump(p.video_sec)}>
                      ▶ {formatVideoTime(p.video_sec)}
                    </button>
                  )}
                  <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => remove(p.seq)}>
                    {t("remove")}
                  </button>
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
