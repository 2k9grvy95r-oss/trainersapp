import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StarInput } from "@/components/star-input";
import { saveSelfRating } from "@/app/(app)/together-actions";

export const SELF_ASPECTS = ["technique", "physical", "mental", "behaviour"] as const;
export type SelfRow = Record<(typeof SELF_ASPECTS)[number], number | null> & { note: string | null };

// "Hoe ging het zelf?": the last trainings the player can still score.
export async function SelfRatingCard({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase.rpc("self_rating_open", { p_player: playerId });
  const rows = (data ?? []) as (SelfRow & { training_id: string; date: string; group_name: string })[];
  if (!rows.length) return null;
  const t = await getTranslations("together");
  const format = await getFormatter();
  const filled = (r: SelfRow) => SELF_ASPECTS.some((a) => r[a]);
  const firstOpen = rows.find((r) => !filled(r))?.training_id;
  return (
    <section id="self" className="flex flex-col gap-2">
      <h2 className="section-title">{t("selfTitle")}</h2>
      <div className="card flex flex-col gap-2">
        <p className="text-sm text-slate-600">{t("selfHelp")}</p>
        {rows.map((r) => (
          <details key={r.training_id} open={r.training_id === firstOpen} className="border-t border-slate-100 pt-2">
            <summary className="cursor-pointer text-sm font-semibold">
              {format.dateTime(new Date(`${r.date}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short" })} · {r.group_name}
              {filled(r) && <span className="text-emerald-700"> ✓</span>}
            </summary>
            <form action={saveSelfRating} className="mt-2 flex flex-col gap-2 text-sm">
              <input type="hidden" name="training_id" value={r.training_id} />
              <input type="hidden" name="player_id" value={playerId} />
              <input type="hidden" name="back" value="/agenda" />
              {SELF_ASPECTS.map((a) => (
                <div key={a} className="flex items-center justify-between gap-2">
                  <span>{t(a)}</span>
                  <StarInput name={a} value={r[a]} label={t(a)} />
                </div>
              ))}
              <input name="note" maxLength={500} defaultValue={r.note ?? ""} placeholder={t("selfNote")} aria-label={t("selfNote")} className="input" />
              <button className="btn-primary self-start">{t("save")}</button>
            </form>
          </details>
        ))}
      </div>
    </section>
  );
}

// Average of the player next to that of the trainers, last 90 days.
export async function SelfCompare({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase.rpc("self_vs_trainer", { p_player: playerId });
  const rows = (data ?? []) as { aspect: (typeof SELF_ASPECTS)[number]; self_avg: number | null; self_count: number; trainer_avg: number | null }[];
  if (!rows.some((r) => r.self_count > 0)) return null;
  const t = await getTranslations("together");
  const bar = (v: number | null, tone: string) => (
    <span className="flex items-center gap-2">
      <span className="h-2 flex-1 rounded-full bg-slate-100">
        <span className={`block h-2 rounded-full ${tone}`} style={{ width: `${(100 * Number(v ?? 0)) / 5}%` }} />
      </span>
      <span className="w-7 text-right font-semibold">{v == null ? "–" : Number(v).toFixed(1)}</span>
    </span>
  );
  return (
    <section className="card flex flex-col gap-3 text-sm">
      <h2 className="font-semibold">{t("compareTitle")}</h2>
      <p className="flex gap-4 text-xs text-slate-600">
        <span><span className="mr-1 inline-block h-2 w-4 rounded-full bg-amber-400" />{t("self")}</span>
        <span><span className="mr-1 inline-block h-2 w-4 rounded-full bg-brand" />{t("trainer")}</span>
      </p>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.aspect} className="grid grid-cols-[6rem_1fr] items-center gap-2">
            <span>{t(r.aspect)}</span>
            <span className="flex flex-col gap-1">
              {bar(r.self_avg, "bg-amber-400")}
              {bar(r.trainer_avg, "bg-brand")}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">{t("compareHelp")}</p>
    </section>
  );
}

// What the players wrote about one training, for its trainers.
export async function SelfOfTraining({ supabase, trainingId, players }: {
  supabase: SupabaseClient;
  trainingId: string;
  players: { id: string; first_name: string; last_name: string }[];
}) {
  const { data } = await supabase.from("self_rating").select("player_id, technique, physical, mental, behaviour, note").eq("training_id", trainingId);
  const rows = (data ?? []) as (SelfRow & { player_id: string })[];
  if (!rows.length) return null;
  const t = await getTranslations("together");
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-semibold">{t("selfOfTraining", { n: rows.length })}</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {players.map((p) => {
          const r = rows.find((x) => x.player_id === p.id);
          if (!r) return null;
          return (
            <li key={p.id}>
              <span className="font-medium">{p.first_name} {p.last_name}</span>
              <span className="block text-xs text-slate-600">
                {SELF_ASPECTS.filter((a) => r[a]).map((a) => `${t(a)} ${r[a]}★`).join(" · ")}
                {r.note && ` · “${r.note}”`}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
