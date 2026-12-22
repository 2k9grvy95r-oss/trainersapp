import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { bookYear, type InterclubBoard } from "@/lib/club";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import { addDrive, decideDrive } from "../../actions";

type Drive = {
  id: string; event_id: string; player_id: string | null; driver_name: string; km: number; note: string | null;
  created_at: string; confirmed_at: string | null; rejected: boolean;
  event: { date: string; name: string; home_team: string | null; away_team: string | null } | null;
};

// Verplaatsingen (as in Ledenbeheer): who drove to which away match and how far. Players register
// their own drive under "Mijn opstellingen"; the interclubleider confirms, and sees the km
// allowance per driver for the season.
export default async function DrivesPage({ params, searchParams }: PageProps<"/club/[club]/drives">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/drives`;
  const t = await getTranslations("competition");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const today = todayBrussels();
  const seasonStart = `${bookYear(today)}-07-01`;

  const [{ data: clubRow }, { data: manage }, { data: drivesData }, { data: setting }, { data: away }, { data: board }] =
    await Promise.all([
      supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
      supabase.rpc("can_manage_interclub", { p_club: club }),
      supabase
        .from("interclub_drive")
        .select("id, event_id, player_id, driver_name, km, note, created_at, confirmed_at, rejected, event:event_id(date, name, home_team, away_team)")
        .eq("club_id", club)
        .gte("created_at", seasonStart)
        .order("created_at", { ascending: false }),
      supabase.from("interclub_setting").select("km_rate_cents").eq("club_id", club).maybeSingle(),
      supabase
        .from("event")
        .select("id, date, name")
        .eq("club_id", club)
        .eq("kind", "interclub")
        .eq("is_home", false)
        .gte("date", addDaysIso(today, -60))
        .lte("date", addDaysIso(today, 14))
        .order("date", { ascending: false }),
      // Through the board: the interclubleider may not read the player table itself.
      supabase.rpc("interclub_board", { p_club: club, p_from: today, p_to: today }),
    ]);
  if (!clubRow || !manage) notFound();
  const players = (board as InterclubBoard | null)?.players ?? [];
  const drives = (drivesData ?? []) as unknown as Drive[];
  const rate = setting?.km_rate_cents ?? 25;
  const money = (c: number) => format.number(c / 100, { style: "currency", currency: "EUR" });
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", timeZone: "UTC" });

  const pending = drives.filter((d) => !d.confirmed_at && !d.rejected);
  const done = drives.filter((d) => d.confirmed_at || d.rejected);
  const totals = new Map<string, number>();
  for (const d of drives.filter((x) => x.confirmed_at)) totals.set(d.driver_name, (totals.get(d.driver_name) ?? 0) + Number(d.km));
  const back = <input type="hidden" name="back" value={path} />;

  const row = (d: Drive, actions: ("confirm" | "reject" | "reopen" | "delete")[]) => (
    <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 last:border-0">
      <div>
        <div className="font-medium">{d.driver_name} · {format.number(Number(d.km))} km</div>
        <div className="text-xs text-slate-500">
          {d.event ? `${day(d.event.date)} · ${d.event.name}` : ""}{d.note ? ` · ${d.note}` : ""}
          {d.rejected ? ` · ${t("rejected")}` : d.confirmed_at ? ` · ${t("confirmed")}` : ""}
        </div>
      </div>
      <div className="flex gap-1">
        {actions.map((a) => (
          <form key={a} action={decideDrive}>
            <input type="hidden" name="id" value={d.id} />
            <input type="hidden" name="decision" value={a} />
            {back}
            <button className={a === "confirm" ? "chip bg-emerald-600 text-white" : a === "delete" ? "chip text-red-700" : "chip"}>{t(`drive_${a}`)}</button>
          </form>
        ))}
      </div>
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("drivesTitle")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href={`/club/${club}/interclub`} label={t("interclub")} tab={null} />
      <Flash msg={sp.msg} />
      <p className="text-xs text-slate-500">{t("drivesHelp", { rate: money(rate) })}</p>

      <section className="card flex flex-col gap-1 text-sm">
        <h2 className="section-title">{t("toConfirm", { count: pending.length })}</h2>
        {pending.length ? <ul>{pending.map((d) => row(d, ["confirm", "reject"]))}</ul> : <p className="text-slate-500">{t("nothingToConfirm")}</p>}
      </section>

      {totals.size > 0 && (
        <section className="card flex flex-col gap-1 text-sm">
          <h2 className="section-title">{t("perDriver")}</h2>
          <ul>
            {[...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name, km]) => (
              <li key={name} className="flex justify-between">
                <span>{name}</span>
                <span>{format.number(km)} km · {money(Math.round(km * rate))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form action={addDrive} className="card flex flex-col gap-2 text-sm">
        <h2 className="section-title">{t("addDrive")}</h2>
        {back}
        <select name="event_id" required className="input" aria-label={t("match")}>
          {(away ?? []).map((e) => (
            <option key={e.id} value={e.id}>{day(e.date)} · {e.name}</option>
          ))}
        </select>
        <select name="player_id" className="input" aria-label={t("driver")} defaultValue="">
          <option value="">{t("otherDriver")}</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <input name="driver" className="input" placeholder={t("driverName")} aria-label={t("driverName")} />
        <input name="km" required inputMode="decimal" className="input" placeholder={t("kmBothWays")} aria-label={t("kmBothWays")} />
        <input name="note" className="input" placeholder={t("driveNote")} aria-label={t("driveNote")} />
        <button className="btn-primary self-start">{t("add")}</button>
      </form>

      {done.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-medium">{t("handled", { count: done.length })}</summary>
          <ul className="mt-2">{done.map((d) => row(d, ["reopen", "delete"]))}</ul>
        </details>
      )}
    </div>
  );
}
