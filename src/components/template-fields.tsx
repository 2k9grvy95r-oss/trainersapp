"use client";

import { useState } from "react";

type Template = { id: string; name: string; duration_min: number };

// Template and total duration: choosing a template fills in its duration, which stays changeable.
export function TemplateFields({
  groups,
  defaultTemplate,
  labels,
  className,
}: {
  groups: { label: string; templates: Template[] }[];
  defaultTemplate: string;
  labels: { template: string; none: string; duration: string };
  className: string;
}) {
  const [minutes, setMinutes] = useState("60");
  const pick = (id: string) => {
    const chosen = groups.flatMap((g) => g.templates).find((x) => x.id === id);
    if (chosen) setMinutes(String(chosen.duration_min));
  };
  return (
    <>
      <label className={className}>
        {labels.template}
        <select name="template_id" defaultValue={defaultTemplate} onChange={(e) => pick(e.target.value)} className="input">
          <option value="">{labels.none}</option>
          {groups.filter((g) => g.templates.length).map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.duration_min} min)
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className={className}>
        {labels.duration}
        <input name="duration_min" type="number" min={15} max={300} step={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} className="input" />
      </label>
    </>
  );
}
