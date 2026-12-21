import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { TabUrl } from "@/components/tab-url";

const TONES = {
  teal: "bg-teal-100 text-teal-800",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-sky-100 text-sky-800",
  rose: "bg-rose-100 text-rose-800",
  violet: "bg-violet-100 text-violet-800",
  slate: "bg-slate-200 text-slate-700",
} as const;
export type Tone = keyof typeof TONES;

export type Tile = {
  href?: string;
  title: string;
  sub?: string | null;
  icon: IconName;
  tone?: Tone;
  badge?: number | null;
  // A tile can also be a form button (e.g. open the group chat).
  form?: { action: (fd: FormData) => Promise<void>; fields: Record<string, string> };
};

function Body({ t }: { t: Tile }) {
  return (
    <>
      <span className={`grid h-9 w-9 place-items-center rounded-xl ${TONES[t.tone ?? "teal"]}`}>
        <Icon name={t.icon} className="h-5 w-5" />
      </span>
      <span className="max-w-full text-[15px] font-bold leading-tight hyphens-auto [overflow-wrap:anywhere]">{t.title}</span>
      {t.sub && <span className="text-xs leading-snug text-slate-500">{t.sub}</span>}
      {!!t.badge && t.badge > 0 && (
        <span className="absolute top-2.5 right-2.5 rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white">
          {t.badge > 99 ? "99+" : t.badge}
        </span>
      )}
    </>
  );
}

const CLS = "card relative flex min-h-[5.5rem] flex-col items-start gap-1.5 p-3 text-left";

// A grid of tiles: the way every larger screen opens its parts.
export function Tiles({ items, cols = 2 }: { items: (Tile | null | false | undefined)[]; cols?: 2 | 3 }) {
  const list = items.filter(Boolean) as Tile[];
  return (
    <nav className={`grid gap-3 ${cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"}`}>
      {list.map((t) =>
        t.form ? (
          <form key={t.title} action={t.form.action} className="contents">
            {Object.entries(t.form.fields).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <button className={CLS}>
              <Body t={t} />
            </button>
          </form>
        ) : (
          <Link key={t.title} href={t.href ?? "#"} className={CLS}>
            <Body t={t} />
          </Link>
        ),
      )}
    </nav>
  );
}

// "← Overview" above an opened part of a hub screen.
// Pass the open part as tab to keep ?tab= in the address after a form.
export function TabBack({ href, label, tab }: { href: string; label: ReactNode; tab?: string | null }) {
  return (
    <>
      <Link href={href} className="self-start text-sm font-semibold text-brand hover:underline">
        ← {label}
      </Link>
      {tab && <TabUrl tab={tab} />}
    </>
  );
}
