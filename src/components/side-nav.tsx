"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { activeHref, type NavItem } from "@/lib/nav-active";

// The menu on a laptop: the hats on top, below them everything of the chosen hat.
export function SideNav({ items, children }: { items: NavItem[]; children: ReactNode }) {
  const t = useTranslations("nav");
  const active = activeHref(items, usePathname());
  return (
    <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col gap-4 overflow-y-auto bg-white p-4 shadow-[1px_0_0_rgba(15,23,42,0.06)] lg:flex print:hidden">
      <Link href="/" className="flex items-center gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand text-sm font-black text-white">T</span>
        <span className="text-lg font-black tracking-tight">Trainersapp</span>
      </Link>
      {children}
      <nav aria-label={t("menu")} className="border-t border-slate-100 pt-3">
        <ul className="flex flex-col gap-0.5">
          {items.map((item) => {
            const on = item.href === active;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={on ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm ${
                    on ? "bg-teal-100 font-bold text-brand" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <Icon name={item.icon} className="h-5 w-5 shrink-0" />
                  <span className="truncate">{t(item.key)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
