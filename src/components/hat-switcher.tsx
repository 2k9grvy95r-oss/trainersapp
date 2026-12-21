"use client";

import { useTranslations } from "next-intl";
import { switchContext } from "@/app/actions";
import { Icon } from "@/components/icons";
import { HAT_STYLE, type Hat } from "@/lib/hats";

export type HatPlaces = { hat: Hat; places: { key: string; name: string; sparring: boolean }[] };

// Choose the hat ("pet"), and below it the place when that hat has more than one.
// layout "row": on top of the screen on a phone; "list": in the side menu on a laptop.
export function HatSwitcher({ hats, current, layout }: { hats: HatPlaces[]; current: string | null; layout: "row" | "list" }) {
  const t = useTranslations("hats");
  const tr = useTranslations("roles");
  const active = hats.find((h) => h.places.some((p) => p.key === current)) ?? hats[0];
  if (!active) return <span className="page-sub">{t("none")}</span>;
  const list = layout === "list";
  const label = (p: HatPlaces["places"][number]) => (p.sparring ? `${p.name} · ${tr("sparring")}` : p.name);
  return (
    <div className="flex flex-col gap-2">
      {hats.length > 1 && (
        <form action={switchContext} role="group" aria-label={t("label")} className={list ? "flex flex-col gap-1" : "flex gap-1.5"}>
          {hats.map((h) => {
            const on = h === active;
            const style = HAT_STYLE[h.hat];
            return (
              <button
                key={h.hat}
                name="context"
                value={on ? (current ?? h.places[0].key) : h.places[0].key}
                aria-pressed={on}
                className={`flex min-w-0 items-center rounded-2xl text-[13px] font-bold ${
                  list ? "gap-2.5 px-2.5 py-2" : "flex-1 flex-col gap-0.5 px-1 py-1.5 shadow-sm ring-1 ring-slate-900/5"
                } ${on ? style.solid : list ? "text-slate-600 hover:bg-slate-100" : "bg-white text-slate-600"}`}
              >
                <Icon name={style.icon} className="h-[18px] w-[18px] shrink-0" />
                <span className="max-w-full truncate">{t(h.hat)}</span>
              </button>
            );
          })}
        </form>
      )}
      {active.places.length > 1 ? (
        <form action={switchContext}>
          <select
            name="context"
            key={current}
            defaultValue={current ?? undefined}
            aria-label={t("place")}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
            className="w-full truncate rounded-xl border-0 bg-white py-2 pr-8 pl-3 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-900/5"
          >
            {active.places.map((p) => (
              <option key={p.key} value={p.key}>
                {label(p)}
              </option>
            ))}
          </select>
        </form>
      ) : (
        <span className={`page-sub block truncate text-xs ${list ? "px-2.5" : ""}`}>
          {hats.length > 1 ? label(active.places[0]) : `${label(active.places[0])} · ${t(active.hat)}`}
        </span>
      )}
    </div>
  );
}
