"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const ITEMS = [
  { href: "/trainings", key: "trainings", icon: "📋" },
  { href: "/exercises", key: "exercises", icon: "🏓" },
  { href: "/groups", key: "groups", icon: "👥" },
  { href: "/chat", key: "chat", icon: "💬" },
  { href: "/more", key: "more", icon: "☰" },
] as const;

export function BottomNav() {
  const t = useTranslations("nav");
  const path = usePathname();
  return (
    <nav className="print:hidden fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:static md:border-0 md:bg-transparent">
      <ul className="mx-auto grid max-w-3xl grid-cols-5">
        {ITEMS.map((item) => {
          const active = path.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className={`flex flex-col items-center gap-0.5 py-2 text-xs ${active ? "font-semibold text-brand" : "text-slate-600"}`}
              >
                <span aria-hidden className="text-lg">{item.icon}</span>
                {t(item.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
