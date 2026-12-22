import { getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answerTraining, remindRsvp, setGroupRsvpReminder } from "@/app/(app)/together-actions";

// "Ik kom" / "Ik kom niet": one tap in the agenda of a player or parent.
export async function RsvpButtons({ trainingId, playerId, coming }: { trainingId: string; playerId: string; coming: boolean | null }) {
  const t = await getTranslations("together");
  return (
    <form action={answerTraining} className="grid flex-1 grid-cols-2 gap-2">
      <input type="hidden" name="training_id" value={trainingId} />
      <input type="hidden" name="player_id" value={playerId} />
      <input type="hidden" name="back" value="/agenda" />
      {([true, false] as const).map((v) => (
        <button
          key={String(v)}
          name="coming"
          value={v ? "1" : "0"}
          aria-pressed={coming === v}
          className={`rounded-xl py-2 text-sm font-semibold ring-1 ring-slate-200 ${
            coming === v ? (v ? "bg-emerald-600 text-white" : "bg-red-600 text-white") : "bg-white text-slate-700"
          }`}
        >
          {t(v ? "coming" : "notComing")}
        </button>
      ))}
    </form>
  );
}

// For the trainers: who comes, who does not, who did not answer yet.
export async function RsvpList({ supabase, training, players }: {
  supabase: SupabaseClient;
  training: { id: string; date: string; group_id: string };
  players: { id: string; first_name: string; last_name: string }[];
}) {
  if (!players.length) return null;
  const t = await getTranslations("together");
  const ids = players.map((p) => p.id);
  const [{ data: rsvps }, { data: absences }, { data: group }] = await Promise.all([
    supabase.from("training_rsvp").select("player_id, coming").eq("training_id", training.id),
    supabase.from("absence").select("player_id").in("player_id", ids).lte("from_date", training.date).gte("to_date", training.date),
    supabase.from("training_group").select("rsvp_reminder").eq("id", training.group_id).maybeSingle(),
  ]);
  const answer = new Map<string, boolean>((absences ?? []).map((a) => [a.player_id as string, false]));
  for (const r of rsvps ?? []) answer.set(r.player_id as string, r.coming as boolean);
  const names = (want: boolean | undefined) =>
    players.filter((p) => answer.get(p.id) === want).map((p) => `${p.first_name} ${p.last_name}`);
  const yes = names(true), no = names(false), open = names(undefined);
  const row = (label: string, list: string[], tone: string) => (
    <li className="flex items-baseline gap-2">
      <span className={`w-8 shrink-0 rounded-full text-center text-xs font-bold ${tone}`}>{list.length}</span>
      <span><span className="font-semibold">{label}</span>{list.length ? `: ${list.join(", ")}` : ""}</span>
    </li>
  );
  return (
    <section id="rsvp" className="card flex flex-col gap-2 text-sm">
      <h2 className="font-semibold">{t("whoComes")}</h2>
      <ul className="flex flex-col gap-1">
        {row(t("yes"), yes, "bg-emerald-600 text-white")}
        {row(t("no"), no, "bg-red-600 text-white")}
        {row(t("noAnswer"), open, "bg-slate-200 text-slate-700")}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {open.length > 0 && (
          <form action={remindRsvp}>
            <input type="hidden" name="training_id" value={training.id} />
            <button className="btn-secondary">{t("remindOpen")}</button>
          </form>
        )}
        <form action={setGroupRsvpReminder}>
          <input type="hidden" name="group_id" value={training.group_id} />
          <input type="hidden" name="back" value={`/trainings/${training.id}`} />
          <input type="hidden" name="on" value={group?.rsvp_reminder ? "0" : "1"} />
          <button className="text-left text-xs text-brand underline">{t(group?.rsvp_reminder ? "autoOff" : "autoOn")}</button>
        </form>
      </div>
    </section>
  );
}
