import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { isoWeekday } from "@/lib/club";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import { deletePlaytime, playtimePresent, playtimeSignUp, savePlaytime } from "../../actions";

type Playtime = {
  id: string; name: string; weekday: number; start_time: string; end_time: string; location: string | null;
  capacity: number | null; responsible_id: string | null; active: boolean;
};
type Att = { playtime_id: string; date: string; player_id: string; signed_up: boolean; present: boolean | null };
type P = { id: string; first_name: string; last_name: string; user_id: string | null };

// Next dates (within two weeks) on which a playtime takes place.
function nextDates(weekday: number, today: string, count = 2) {
  const out: string[] = [];
  for (let i = 0; i < 21 && out.length < count; i++) {
    const d = addDaysIso(today, i);
    if (isoWeekday(d) === weekday) out.push(d);
  }
  return out;
}

// Speelmomenten (free play, as in Ledenbeheer): members sign up for a date (with a maximum),
// the responsible ticks who was there; the club administration manages the moments.
export default async function PlaytimesPage({ params, searchParams }: PageProps<"/club/[club]/playtimes">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/playtimes`;
  const t = await getTranslations("members");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const today = todayBrussels();

  const [{ data: clubRow }, { data: admin }, { data: ptData }, { data: playersData }, { data: kids }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_playtime").select("id, name, weekday, start_time, end_time, location, capacity, responsible_id, active").eq("club_id", club).order("weekday").order("start_time"),
    supabase.from("player").select("id, first_name, last_name, user_id").eq("club_id", club).eq("active", true).is("deleted_at", null).order("last_name"),
    supabase.from("parent_child").select("player_id").eq("parent_id", user.id),
  ]);
  if (!clubRow) notFound();
  const playtimes = (ptData ?? []) as Playtime[];
  const players = (playersData ?? []) as P[];
  const mine = players.filter((p) => p.user_id === user.id || (kids ?? []).some((k) => k.player_id === p.id));
  const dates = [...new Set(playtimes.flatMap((pt) => nextDates(pt.weekday, today)))];
  const pick = typeof sp.p === "string" ? playtimes.find((pt) => pt.id === sp.p) : undefined;
  const pickDate = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;
  const { data: attData } = playtimes.length
    ? await supabase
        .from("playtime_attendance")
        .select("playtime_id, date, player_id, signed_up, present")
        .in("playtime_id", playtimes.map((pt) => pt.id))
        .in("date", pick ? [...dates, pickDate] : dates)
    : { data: [] };
  const att = (attData ?? []) as Att[];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const weekdayName = (n: number) => format.dateTime(dayDate(`2024-01-0${n}`), { weekday: "long", timeZone: "UTC" });
  const name = (id: string) => {
    const p = players.find((x) => x.id === id);
    return p ? `${p.first_name} ${p.last_name}` : "?";
  };
  const back = (extra = "") => <input type="hidden" name="back" value={`${path}${extra}`} />;
  const canMark = (pt: Playtime) => admin || pt.responsible_id === user.id;
  const accounts = players.filter((p) => p.user_id);

  // --- Attendance list of one moment on one date ---
  if (pick && canMark(pick)) {
    const rows = att.filter((a) => a.playtime_id === pick.id && a.date === pickDate);
    const signed = new Set(rows.filter((a) => a.signed_up).map((a) => a.player_id));
    const present = new Set(rows.filter((a) => a.present).map((a) => a.player_id));
    const ordered = [...players].sort((a, b) => Number(signed.has(b.id)) - Number(signed.has(a.id)) || a.last_name.localeCompare(b.last_name));
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="page-title">{pick.name}</h1>
          <p className="page-sub">{day(pickDate)} · {pick.start_time.slice(0, 5)}–{pick.end_time.slice(0, 5)}</p>
        </div>
        <TabBack href={path} label={t("playtimes")} tab={null} />
        <Flash msg={sp.msg} />
        <div className="flex items-center justify-between text-sm">
          <Link href={`${path}?p=${pick.id}&date=${addDaysIso(pickDate, -7)}`} className="chip">← {day(addDaysIso(pickDate, -7))}</Link>
          <Link href={`${path}?p=${pick.id}&date=${addDaysIso(pickDate, 7)}`} className="chip">{day(addDaysIso(pickDate, 7))} →</Link>
        </div>
        <form action={playtimePresent} className="card flex flex-col gap-2 text-sm">
          <input type="hidden" name="playtime_id" value={pick.id} />
          <input type="hidden" name="date" value={pickDate} />
          {back(`?p=${pick.id}&date=${pickDate}`)}
          <p className="text-xs text-slate-500">{t("presentHelp", { signed: signed.size })}</p>
          <div className="grid max-h-[60vh] grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
            {ordered.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input type="checkbox" name="present" value={p.id} defaultChecked={present.has(p.id) || (rows.every((r) => r.present === null) && signed.has(p.id))} />
                {p.first_name} {p.last_name}{signed.has(p.id) ? <span className="text-xs text-emerald-700"> · {t("signedUp")}</span> : null}
              </label>
            ))}
          </div>
          <button className="btn-primary self-start">{t("savePresent")}</button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("playtimes")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />
      {playtimes.filter((pt) => pt.active).length === 0 && <p className="card text-sm text-slate-600">{t("noPlaytimes")}</p>}

      {playtimes.filter((pt) => pt.active).map((pt) => (
        <section key={pt.id} className="card flex flex-col gap-2 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <div className="font-semibold">{pt.name}</div>
            <span className="text-xs text-slate-500">{weekdayName(pt.weekday)} {pt.start_time.slice(0, 5)}–{pt.end_time.slice(0, 5)}</span>
          </div>
          {pt.location && <div className="text-xs text-slate-500">{pt.location}</div>}
          {nextDates(pt.weekday, today).map((d) => {
            const rows = att.filter((a) => a.playtime_id === pt.id && a.date === d && a.signed_up);
            const full = pt.capacity != null && rows.length >= pt.capacity;
            return (
              <div key={d} className="flex flex-col gap-1 border-t border-slate-100 pt-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{day(d)}</span>
                  <span className={`text-xs ${full ? "text-red-700" : "text-slate-500"}`}>
                    {pt.capacity ? t("spots", { taken: rows.length, capacity: pt.capacity }) : t("signedCount", { count: rows.length })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {mine.map((p) => {
                    const on = rows.some((r) => r.player_id === p.id);
                    return (
                      <form key={p.id} action={playtimeSignUp}>
                        <input type="hidden" name="playtime_id" value={pt.id} />
                        <input type="hidden" name="date" value={d} />
                        <input type="hidden" name="player_id" value={p.id} />
                        <input type="hidden" name="on" value={on ? "0" : "1"} />
                        {back()}
                        <button disabled={!on && full} className={`chip ${on ? "bg-emerald-600 text-white" : ""}`}>
                          {mine.length > 1 ? `${p.first_name}: ` : ""}{on ? t("iCome") : t("signUp")}
                        </button>
                      </form>
                    );
                  })}
                </div>
                {canMark(pt) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    {rows.length > 0 && <span>{rows.map((r) => name(r.player_id)).join(", ")}</span>}
                    <Link href={`${path}?p=${pt.id}&date=${d}`} className="text-brand">{t("attendance")}</Link>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}

      {admin && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-medium">{t("managePlaytimes")}</summary>
          <div className="mt-2 flex flex-col gap-3">
            {[...playtimes, null].map((pt) => (
              <form key={pt?.id ?? "new"} action={savePlaytime} className="flex flex-col gap-2 border-t border-slate-100 pt-2">
                <input type="hidden" name="club_id" value={club} />
                {pt && <input type="hidden" name="id" value={pt.id} />}
                {back()}
                <span className="label">{pt ? pt.name : t("newPlaytime")}</span>
                <input name="name" required className="input" defaultValue={pt?.name ?? ""} placeholder={t("playtimeName")} aria-label={t("playtimeName")} />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select name="weekday" className="input" defaultValue={pt?.weekday ?? 1} aria-label={t("weekday")}>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{weekdayName(n)}</option>)}
                  </select>
                  <input name="start_time" type="time" required className="input" defaultValue={pt?.start_time.slice(0, 5) ?? "19:00"} aria-label={t("from")} />
                  <input name="end_time" type="time" required className="input" defaultValue={pt?.end_time.slice(0, 5) ?? "21:00"} aria-label={t("to")} />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input name="location" className="input" defaultValue={pt?.location ?? ""} placeholder={t("location")} aria-label={t("location")} />
                  <input name="capacity" type="number" min={1} className="input" defaultValue={pt?.capacity ?? ""} placeholder={t("capacity")} aria-label={t("capacity")} />
                </div>
                <select name="responsible_id" className="input" defaultValue={pt?.responsible_id ?? ""} aria-label={t("responsible")}>
                  <option value="">{t("responsible")}: –</option>
                  {accounts.map((p) => <option key={p.id} value={p.user_id as string}>{p.first_name} {p.last_name}</option>)}
                </select>
                {pt && (
                  <label className="flex items-center gap-2">
                    <input type="hidden" name="active" value="off" />
                    <input type="checkbox" name="active" value="on" defaultChecked={pt.active} />
                    {t("active")}
                  </label>
                )}
                <div className="flex gap-2">
                  <button className="btn-primary">{pt ? t("save") : t("add")}</button>
                </div>
              </form>
            ))}
            {playtimes.map((pt) => (
              <form key={`del-${pt.id}`} action={deletePlaytime} className="self-start">
                <input type="hidden" name="id" value={pt.id} />
                {back()}
                <button className="text-xs text-red-700 hover:underline">{t("deleteNamed", { name: pt.name })}</button>
              </form>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
