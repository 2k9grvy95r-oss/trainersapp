import { getFormatter, getTranslations } from "next-intl/server";
import { RuleLink } from "@/components/rule-link";
import type { createClient } from "@/lib/supabase/server";
import { ruleSeason } from "@/lib/rules";
import { dayDate } from "@/lib/volunteer";
import { saveDuty } from "../../../../club/year-actions";

// The duties of a club of the VTTL (Intern Reglement 8.4), once a season. The app sees two things itself:
// chair and secretary may not be the same person, and a change of the board has to be reported.
const ITEMS = ["board", "changes", "first_aid", "umpire_book", "phone", "inform"] as const;
type Item = (typeof ITEMS)[number];
type Row = { item: Item; done_on: string; note: string | null };

export async function loadDuties(supabase: Awaited<ReturnType<typeof createClient>>, club: string, today: string) {
  const season = ruleSeason(today);
  const [{ data: rowData }, { data: change }, { data: people }] = await Promise.all([
    supabase.from("club_check").select("item, done_on, note").eq("club_id", club).eq("season", season),
    supabase.from("club_board_change").select("changed_on").eq("club_id", club).maybeSingle(),
    supabase.rpc("org_functions", { p_type: "club", p_org: club }),
  ]);
  const rows = new Map(((rowData ?? []) as Row[]).map((r) => [r.item, r]));
  // Reporting the whole board counts as reporting the change too.
  const reported = [rows.get("board")?.done_on, rows.get("changes")?.done_on].filter(Boolean).sort().at(-1);
  const changed = change && (!reported || change.changed_on > reported) ? (change.changed_on as string) : null;
  const list = (people ?? []) as { user_id: string; function: string; name: string }[];
  const chairs = list.filter((p) => p.function === "chair");
  const secretaries = list.filter((p) => p.function === "secretary");
  const same = chairs.find((c) => secretaries.some((s) => s.user_id === c.user_id))?.name ?? null;
  const isOpen = (i: Item) => (i === "changes" ? !!changed : !rows.has(i));
  const open = ITEMS.filter(isOpen).length + (same || !chairs.length || !secretaries.length ? 1 : 0);
  return { season, rows, changed, same, chair: chairs.map((c) => c.name).join(", "), secretary: secretaries.map((s) => s.name).join(", "), isOpen, open };
}

export async function ClubDuties({ club, admin, data }: { club: string; admin: boolean; data: Awaited<ReturnType<typeof loadDuties>> }) {
  const t = await getTranslations("clubYear");
  const format = await getFormatter();
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const { season, rows, changed, same, chair, secretary, isOpen } = data;
  const mark = (ok: boolean) => (
    <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold ${ok ? "bg-emerald-600 text-white" : "bg-amber-200 text-amber-900"}`}>{ok ? "✓" : "!"}</span>
  );
  const peopleOk = !same && !!chair && !!secretary;
  return (
    <section className="card flex flex-col gap-3 text-sm">
      <h2 className="font-semibold">{t("dutiesTitle", { season: `${season}-${season + 1}` })} <RuleLink rule="clubDuties" /></h2>
      <p className="text-slate-600">{t("dutiesHelp")}</p>
      <ul className="flex flex-col divide-y divide-slate-100">
        <li className="flex gap-2 py-2">
          {mark(peopleOk)}
          <div>
            <div className="font-medium">{t("duty_people")}</div>
            <div className={`text-xs ${peopleOk ? "text-slate-500" : "text-amber-800"}`}>
              {same ? t("samePerson", { name: same }) : peopleOk ? t("twoPeople", { chair, secretary }) : t("noPeople")}
            </div>
          </div>
        </li>
        {ITEMS.map((i) => {
          const row = rows.get(i);
          const ok = !isOpen(i);
          return (
            <li key={i} className="flex gap-2 py-2">
              {mark(ok)}
              <div className="flex flex-1 flex-col gap-1">
                <div className="font-medium">{t(`duty_${i}`)}</div>
                <div className="text-xs text-slate-500">{t(`duty_${i}_help`)}</div>
                {i === "changes" && <div className={`text-xs ${changed ? "font-medium text-amber-800" : "text-slate-500"}`}>{changed ? t("changedOn", { date: day(changed) }) : t("noChange")}</div>}
                {row && ok && <div className="text-xs font-medium text-emerald-800">{t("doneOn", { date: day(row.done_on) })}{row.note && ` · ${row.note}`}</div>}
                {admin && (ok ? row && (
                  <form action={saveDuty}>
                    <input type="hidden" name="club_id" value={club} />
                    <input type="hidden" name="season" value={season} />
                    <input type="hidden" name="item" value={i} />
                    <button name="undo" value="1" className="text-xs text-slate-500 underline" aria-label={t("undoNamed", { name: t(`duty_${i}`) })}>{t("undo")}</button>
                  </form>
                ) : (
                  <form action={saveDuty} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="club_id" value={club} />
                    <input type="hidden" name="season" value={season} />
                    <input type="hidden" name="item" value={i} />
                    <input name="note" maxLength={300} className="input flex-1 py-1" placeholder={t("note")} aria-label={t("noteNamed", { name: t(`duty_${i}`) })} />
                    <button className="btn-secondary py-1" aria-label={t("doneNamed", { name: t(`duty_${i}`) })}>{t("done")}</button>
                  </form>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
