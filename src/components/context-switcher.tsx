"use client";

import { useTranslations } from "next-intl";
import { switchContext } from "@/app/actions";

type Option = { key: string; role: string; scopeName: string };

// Profile switcher at the top of every screen: club/level + role.
export function ContextSwitcher({ options, current }: { options: Option[]; current: string | null }) {
  const t = useTranslations("roles");
  const tc = useTranslations("context");
  if (options.length === 0) {
    return <span className="text-sm text-white/80">{tc("none")}</span>;
  }
  if (options.length === 1) {
    const o = options[0];
    return (
      <span className="truncate text-sm text-white/90">
        {o.scopeName} · {t(o.role)}
      </span>
    );
  }
  return (
    <form action={switchContext}>
      <label className="sr-only" htmlFor="context">
        {tc("label")}
      </label>
      <select
        id="context"
        name="context"
        defaultValue={current ?? undefined}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="max-w-[16rem] truncate rounded-md border-0 bg-white/15 px-2 py-1 text-sm text-white"
      >
        {options.map((o) => (
          <option key={o.key} value={o.key} className="text-slate-900">
            {o.scopeName} · {t(o.role)}
          </option>
        ))}
      </select>
    </form>
  );
}
