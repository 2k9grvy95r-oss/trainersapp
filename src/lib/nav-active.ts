import type { IconName } from "@/components/icons";

export type NavItem = { href: string; key: string; icon: IconName };

// The longest matching item is the active one (/players/x beats /).
export function activeHref(items: NavItem[], path: string) {
  return items
    .filter((i) => (i.href === "/" ? path === "/" : path === i.href || path.startsWith(`${i.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}
