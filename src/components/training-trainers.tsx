"use client";

import { useEffect, useRef, useState } from "react";
import { trainerOptions } from "@/app/(app)/trainings/actions";

type Option = { id: string; name: string };
export type TrainerLabels = {
  trainer1: string;
  trainer2: string;
  none: string;
  scorer: string;
  scorer1: string;
  scorer2: string;
  scorerHelp: string;
};

// Trainer 1, trainer 2 and who of the two enters the scores. In the "new training" form
// the list follows the group that is picked (select name="group_id" in the same form).
export function TrainingTrainers({
  groupId,
  me,
  initial,
  trainer1,
  trainer2,
  coRates = false,
  labels,
}: {
  groupId: string;
  me: Option;
  initial?: Option[];
  trainer1?: string | null;
  trainer2?: string | null;
  coRates?: boolean;
  labels: TrainerLabels;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [options, setOptions] = useState<Option[]>(initial ?? []);
  const [first, setFirst] = useState(trainer1 ?? me.id);
  const [second, setSecond] = useState(trainer2 ?? "");
  const [scorer, setScorer] = useState(coRates && trainer2 ? "2" : "1");

  useEffect(() => {
    const select = ref.current
      ?.closest("form")
      ?.querySelector<HTMLSelectElement>('select[name="group_id"]');
    let live = true;
    const load = (group: string) =>
      trainerOptions(group)
        .then((list) => {
          if (!live) return;
          setOptions(list);
          setSecond((s) => (list.some((o) => o.id === s) ? s : ""));
        })
        .catch(() => {});
    if (!initial) load(select?.value || groupId);
    const onChange = () => select && load(select.value);
    select?.addEventListener("change", onChange);
    return () => {
      live = false;
      select?.removeEventListener("change", onChange);
    };
  }, [groupId, initial]);

  const all = [...options];
  if (!all.some((o) => o.id === me.id)) all.unshift(me);
  const label = "flex flex-col gap-1 text-sm font-medium";
  const hasSecond = !!second && second !== first;

  return (
    <div ref={ref} className="grid gap-3 sm:col-span-2 grid-cols-1 sm:grid-cols-2">
      <label className={label}>
        {labels.trainer1}
        <select
          name="trainer_id"
          value={first}
          onChange={(e) => setFirst(e.target.value)}
          className="input"
        >
          {all.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {labels.trainer2}
        <select
          name="co_trainer_id"
          value={second}
          onChange={(e) => setSecond(e.target.value)}
          className="input"
        >
          <option value="">{labels.none}</option>
          {all
            .filter((o) => o.id !== first)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
        </select>
      </label>
      <fieldset className="flex flex-col gap-1 text-sm sm:col-span-2">
        <legend className="font-medium">{labels.scorer}</legend>
        <div className="flex flex-wrap gap-2">
          {(["1", "2"] as const).map((v) => (
            <label
              key={v}
              className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 ${scorer === v && (v === "1" || hasSecond) ? "border-brand bg-teal-50 font-semibold" : "border-slate-200"} ${v === "2" && !hasSecond ? "opacity-50" : ""}`}
            >
              <input
                type="radio"
                name="scorer"
                value={v}
                checked={
                  v === "1"
                    ? scorer === "1" || !hasSecond
                    : scorer === "2" && hasSecond
                }
                disabled={v === "2" && !hasSecond}
                onChange={() => setScorer(v)}
              />
              {v === "1" ? labels.scorer1 : labels.scorer2}
            </label>
          ))}
        </div>
        <span className="text-xs text-slate-500">{labels.scorerHelp}</span>
      </fieldset>
    </div>
  );
}
