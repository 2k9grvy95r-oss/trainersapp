import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { setAvailability } from "@/app/(app)/interclub-actions";

type Row = {
  event_id: string;
  date: string;
  start_time: string | null;
  name: string;
  own_team: string | null;
  is_home: boolean | null;
  my_team: boolean;
  status: string | null;
  note: string | null;
};

const STATUS = ["yes", "maybe", "no"] as const;
const COLORS: Record<string, string> = {
  yes: "bg-emerald-600 text-white",
  maybe: "bg-amber-500 text-white",
  no: "bg-red-600 text-white",
};

// "Kan je spelen?": the club's interclub matches of the next weeks with three big buttons.
// Matches of the teams the player played for come first; the others are folded away.
export async function AvailabilityCard({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const { data } = await supabase.rpc("availability_events", { p_player: playerId });
  const rows = (data ?? []) as Row[];
  if (!rows.length) return null;
  const t = await getTranslations("availability");
  const format = await getFormatter();
  const mine = rows.filter((r) => r.my_team);
  const others = rows.filter((r) => !r.my_team);
  const first = mine.length ? mine : others;
  const rest = mine.length ? others : [];

  const item = (r: Row) => (
    <li key={r.event_id} className="flex flex-col gap-2 border-t border-slate-100 pt-3 first:border-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{r.name}</span>
        <span className="shrink-0 text-sm text-slate-500">
          {format.dateTime(new Date(r.date), { weekday: "short", day: "numeric", month: "short" })}
          {r.start_time ? ` · ${r.start_time.slice(0, 5)}` : ""}
        </span>
      </div>
      <form action={setAvailability} className="flex flex-col gap-2">
        <input type="hidden" name="event_id" value={r.event_id} />
        <input type="hidden" name="player_id" value={playerId} />
        <input type="hidden" name="back" value="/#availability" />
        <input type="hidden" name="note" value={r.note ?? ""} />
        <div className="grid grid-cols-3 gap-2">
          {STATUS.map((s) => (
            <button
              key={s}
              name="status"
              value={s}
              aria-pressed={r.status === s}
              className={`rounded-xl py-2.5 text-sm font-semibold ring-1 ring-slate-200 ${r.status === s ? COLORS[s] : "bg-white text-slate-700"}`}
            >
              {t(s)}
            </button>
          ))}
        </div>
      </form>
      {r.status && (
        <form action={setAvailability} className="flex gap-2">
          <input type="hidden" name="event_id" value={r.event_id} />
          <input type="hidden" name="player_id" value={playerId} />
          <input type="hidden" name="back" value="/#availability" />
          <input type="hidden" name="status" value={r.status} />
          <input name="note" defaultValue={r.note ?? ""} maxLength={300} placeholder={t("notePlaceholder")} aria-label={t("note")} className="input flex-1 text-sm" />
          <button className="btn-secondary text-sm">{t("saveNote")}</button>
        </form>
      )}
    </li>
  );

  return (
    <section id="availability" className="flex flex-col gap-2">
      <h2 className="section-title">{t("title")}</h2>
      <div className="card flex flex-col gap-3">
        <p className="text-sm text-slate-600">{t("help")}</p>
        <ul className="flex flex-col gap-3">{first.map(item)}</ul>
        {rest.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-brand">{t("otherTeams", { n: rest.length })}</summary>
            <ul className="mt-3 flex flex-col gap-3">{rest.map(item)}</ul>
          </details>
        )}
      </div>
    </section>
  );
}

type ListRow = { player_id: string; name: string; ranking: string | null; status: string | null; note: string | null; in_team: boolean };

// Staff overview on the match page: who can play, who cannot, who did not answer.
export async function AvailabilityList({ supabase, eventId }: { supabase: SupabaseClient; eventId: string }) {
  const { data } = await supabase.rpc("event_availability_list", { p_event: eventId });
  const rows = (data ?? []) as ListRow[];
  const t = await getTranslations("availability");
  const count = (s: string | null) => rows.filter((r) => r.status === s).length;
  return (
    <section id="availability" className="card flex flex-col gap-3">
      <h2 className="font-semibold">{t("overview")}</h2>
      <div className="grid grid-cols-4 gap-2 text-center text-xs">
        {[...STATUS, null].map((s) => (
          <div key={s ?? "none"} className={`rounded-xl py-2 ${s ? COLORS[s] : "bg-slate-100 text-slate-600"}`}>
            <div className="text-lg font-bold">{count(s)}</div>
            {s ? t(s) : t("noAnswer")}
          </div>
        ))}
      </div>
      {!rows.length && <p className="text-sm text-slate-600">{t("nobody")}</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {rows.map((r) => (
          <li key={r.player_id} className="flex items-center justify-between gap-2">
            <span>
              {r.name} {r.ranking && <span className="font-mono text-xs text-slate-500">{r.ranking}</span>}
              {r.note && <span className="block text-xs text-slate-500">{r.note}</span>}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.status ? COLORS[r.status] : "bg-slate-100 text-slate-500"}`}>
              {r.status ? t(r.status) : t("noAnswer")}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">{t("overviewHelp")}</p>
    </section>
  );
}
