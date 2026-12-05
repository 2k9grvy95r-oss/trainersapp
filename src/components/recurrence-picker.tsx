"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { recurrenceInfo } from "@/app/(app)/trainings/recurrence-actions";
import { COMMUNITIES, seriesDates, type Community, type DayOff } from "@/lib/recurrence";

export type RecurrenceLabels = {
  repeat: string;
  once: string;
  weekly: string;
  biweekly: string;
  until: string;
  skipTitle: string;
  skipPublic: string;
  skipSchool: string;
  skipClosed: string;
  closedCount: string; // "{count}" is replaced
  community: string;
  communities: Record<Community, string>;
  preview: string; // "{count}" is replaced
  previewHelp: string;
  noHolidays: string;
  tooMany: string;
};

// "Repeat" part of a training form: every week or every two weeks until a date, optionally
// skipping public holidays, school holidays and closed days (nothing is skipped unless ticked).
// The preview lists every date with a checkbox (name="dates"), so single dates can be left out.
// Start date: the form's input[name="date"]; group: the form's select[name="group_id"] or groupId.
export function RecurrencePicker({
  groupId,
  holidays,
  defaultUntil,
  labels,
  locale,
}: {
  groupId: string;
  holidays: DayOff[];
  defaultUntil: string;
  labels: RecurrenceLabels;
  locale: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState("");
  const [every, setEvery] = useState(0);
  const [until, setUntil] = useState(defaultUntil);
  const [skipPublic, setSkipPublic] = useState(false);
  const [skipSchool, setSkipSchool] = useState(false);
  const [skipClosed, setSkipClosed] = useState(false);
  const [community, setCommunity] = useState<Community>("nl");
  const [closed, setClosed] = useState<DayOff[]>([]);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    const form = ref.current?.closest("form");
    const dateInput = form?.querySelector<HTMLInputElement>('input[name="date"]');
    const select = form?.querySelector<HTMLSelectElement>('select[name="group_id"]');
    let live = true;
    const load = (group: string) =>
      recurrenceInfo(group)
        .then((info) => {
          if (!live) return;
          setCommunity(info.community);
          setClosed(info.closed);
        })
        .catch(() => {});
    load(select?.value || groupId);
    setStart(dateInput?.value ?? "");
    const onDate = () => setStart(dateInput?.value ?? "");
    const onGroup = () => select && load(select.value);
    dateInput?.addEventListener("input", onDate);
    dateInput?.addEventListener("change", onDate);
    select?.addEventListener("change", onGroup);
    return () => {
      live = false;
      dateInput?.removeEventListener("input", onDate);
      dateInput?.removeEventListener("change", onDate);
      select?.removeEventListener("change", onGroup);
    };
  }, [groupId]);

  const off = useMemo(() => [...holidays, ...closed], [holidays, closed]);
  const dates = useMemo(
    () => (every ? seriesDates(start, until, every, off, { skipPublic, skipSchool, skipClosed, community }) : []),
    [every, start, until, off, skipPublic, skipSchool, skipClosed, community],
  );
  const isOn = (d: { date: string; reason: string | null }) => (d.reason ? ticked.has(d.date) : !unticked.has(d.date));
  const toggle = (d: { date: string; reason: string | null }, on: boolean) => {
    const set = d.reason ? new Set(ticked) : new Set(unticked);
    if (d.reason ? on : !on) set.add(d.date);
    else set.delete(d.date);
    if (d.reason) setTicked(set);
    else setUnticked(set);
  };
  const count = dates.filter(isOn).length;
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const label = "flex flex-col gap-1 text-sm font-medium";
  const check = "flex items-center gap-2 text-sm";

  return (
    <div ref={ref} className="flex flex-col gap-3 sm:col-span-2">
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
        <label className={label}>
          {labels.repeat}
          <select name="repeat" value={every} onChange={(e) => setEvery(Number(e.target.value))} className="input">
            <option value={0}>{labels.once}</option>
            <option value={1}>{labels.weekly}</option>
            <option value={2}>{labels.biweekly}</option>
          </select>
        </label>
        {every > 0 && (
          <label className={label}>
            {labels.until}
            <input type="date" value={until} min={start || undefined} onChange={(e) => setUntil(e.target.value)} className="input" required />
          </label>
        )}
      </div>
      {every > 0 && (
        <>
          <fieldset className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
            <legend className="px-1 text-sm font-medium">{labels.skipTitle}</legend>
            <label className={check}>
              <input type="checkbox" checked={skipPublic} onChange={(e) => setSkipPublic(e.target.checked)} />
              {labels.skipPublic}
            </label>
            <label className={check}>
              <input type="checkbox" checked={skipSchool} onChange={(e) => setSkipSchool(e.target.checked)} />
              {labels.skipSchool}
            </label>
            {skipSchool && (
              <label className="ml-6 flex flex-wrap items-center gap-2 text-sm">
                {labels.community}
                <select value={community} onChange={(e) => setCommunity(e.target.value as Community)} className="input py-1">
                  {COMMUNITIES.map((c) => (
                    <option key={c} value={c}>
                      {labels.communities[c]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className={check}>
              <input type="checkbox" checked={skipClosed} onChange={(e) => setSkipClosed(e.target.checked)} />
              {labels.skipClosed}
              <span className="text-xs text-slate-500">{labels.closedCount.replace("{count}", String(closed.length))}</span>
            </label>
            {!holidays.length && <p className="text-xs text-amber-700">{labels.noHolidays}</p>}
          </fieldset>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">{labels.preview.replace("{count}", String(count))}</p>
            <p className="text-xs text-slate-500">{labels.previewHelp}</p>
            <ul className="grid gap-x-4 gap-y-1 grid-cols-1 sm:grid-cols-2">
              {dates.map((d) => (
                <li key={d.date}>
                  <label className={`${check} ${isOn(d) ? "" : "text-slate-400"}`}>
                    <input type="checkbox" name="dates" value={d.date} checked={isOn(d)} onChange={(e) => toggle(d, e.target.checked)} />
                    <span className={isOn(d) ? "" : "line-through"}>{fmt.format(new Date(`${d.date}T12:00:00Z`))}</span>
                    {d.reason && <span className="text-xs text-amber-700">{d.reason}</span>}
                  </label>
                </li>
              ))}
            </ul>
            {dates.length >= 60 && <p className="text-xs text-amber-700">{labels.tooMany}</p>}
          </div>
        </>
      )}
    </div>
  );
}
