"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/icons";
import type { NavItem } from "@/lib/nav";

// Floating menu bar at the bottom, on phone and computer alike; the items depend on the chosen profile.
export function BottomNav({ items }: { items: NavItem[] }) {
  const t = useTranslations("nav");
  const path = usePathname();
  // The longest matching item is the active one (/players/x beats /).
  const active = items
    .filter((i) => (i.href === "/" ? path === "/" : path === i.href || path.startsWith(`${i.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav className="print:hidden fixed inset-x-3 bottom-3 z-20 mx-auto max-w-md rounded-[1.75rem] bg-white/85 p-1.5 shadow-[0_8px_30px_rgba(15,23,42,0.15)] ring-1 ring-slate-900/5 backdrop-blur-md mb-[env(safe-area-inset-bottom)]">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const on = item.href === active;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 rounded-[1.4rem] py-1.5 text-[11px] ${
                  on ? "bg-teal-100 font-bold text-brand" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Icon name={item.icon} className="h-[22px] w-[22px]" />
                <span className="max-w-full truncate px-0.5">{t(item.key)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
