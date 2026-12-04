"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/components/icons";

const ITEMS: { href: string; key: string; icon: IconName }[] = [
  { href: "/", key: "home", icon: "home" },
  { href: "/trainings", key: "trainings", icon: "trainings" },
  { href: "/exercises", key: "exercises", icon: "exercises" },
  { href: "/groups", key: "groups", icon: "groups" },
  { href: "/more", key: "more", icon: "more" },
];

// Floating menu bar at the bottom, on phone and computer alike.
export function BottomNav() {
  const t = useTranslations("nav");
  const path = usePathname();
  return (
    <nav className="print:hidden fixed inset-x-3 bottom-3 z-20 mx-auto max-w-md rounded-[1.75rem] bg-white/85 p-1.5 shadow-[0_8px_30px_rgba(15,23,42,0.15)] ring-1 ring-slate-900/5 backdrop-blur-md mb-[env(safe-area-inset-bottom)]">
      <ul className="grid grid-cols-5">
        {ITEMS.map((item) => {
          const active = item.href === "/" ? path === "/" : path.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 rounded-[1.4rem] py-1.5 text-[11px] ${
                  active ? "bg-teal-100 font-bold text-brand" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Icon name={item.icon} className="h-[22px] w-[22px]" />
                {t(item.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
