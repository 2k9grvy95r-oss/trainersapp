import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getHeaderInfo, requireUser } from "@/lib/supabase/server";
import { contextKey, getCurrentContext, groupHats } from "@/lib/context";
import { HatSwitcher } from "@/components/hat-switcher";
import { SideNav } from "@/components/side-nav";
import { BottomNav } from "@/components/bottom-nav";
import { Icon } from "@/components/icons";
import { UsageTracker } from "@/components/usage-tracker";
import { navFor } from "@/lib/nav";

function Badge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-4 text-white">
      {n > 99 ? "99+" : n}
    </span>
  );
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");
  const [{ contexts, current }, me] = await Promise.all([getCurrentContext(supabase, user.id), getHeaderInfo()]);
  // Initials for the round button that opens "Ik" (account and settings).
  const name = (me?.full_name || me?.email || "?").trim();
  const initials = name.includes("@")
    ? name.slice(0, 2).toUpperCase()
    : name.split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase();
  const live = Number(me?.live ?? 0);
  const count = Number(me?.notifications ?? 0);
  const chat = Number(me?.chat ?? 0);
  const hats = groupHats(contexts).map((g) => ({
    hat: g.hat,
    places: g.places.map((c) => ({ key: contextKey(c), name: c.scope_name, sparring: c.role === "sparring" })),
  }));
  const chosen = current ? contextKey(current) : null;
  const nav = navFor(current);
  const t = await getTranslations("notifications");
  const tn = await getTranslations("nav");

  return (
    <div className="flex flex-1 flex-col lg:not-print:pl-60">
      <SideNav items={nav.side}>
        <HatSwitcher hats={hats} current={chosen} layout="list" />
      </SideNav>
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md print:hidden">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 pt-3 pb-2 lg:max-w-5xl lg:justify-end lg:px-8">
          <Link href="/" className="flex items-center gap-2 lg:hidden">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand text-sm font-black text-white">T</span>
            <span className="text-lg font-black tracking-tight">Trainersapp</span>
          </Link>
          <span className="flex items-center gap-1.5">
            {/* LIVE: today's matches of the own club and of one's selections; red while games are being played. */}
            <Link
              href="/live"
              className={`relative grid h-10 min-w-11 place-items-center rounded-full px-2 text-[11px] font-extrabold tracking-tight shadow-sm ring-1 ${
                live > 0 ? "bg-red-600 text-white ring-red-600/20" : "bg-white text-slate-600 ring-slate-900/5"
              }`}
              aria-label={`${tn("live")}: ${live}`}
            >
              LIVE
              {live > 0 && (
                <span className="absolute -top-1 -right-1 rounded-full bg-white px-1.5 text-[10px] font-bold leading-4 text-red-600 shadow">
                  {live > 99 ? "99+" : live}
                </span>
              )}
            </Link>
            <Link
              href="/chat"
              className="relative grid h-10 w-10 place-items-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-900/5"
              aria-label={`${tn("chat")}: ${chat}`}
            >
              <Icon name="chat" className="h-5 w-5" />
              <Badge n={chat} />
            </Link>
            <Link
              href="/notifications"
              className="relative grid h-10 w-10 place-items-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-900/5"
              aria-label={`${t("title")}: ${count}`}
            >
              <Icon name="bell" className="h-5 w-5" />
              <Badge n={count} />
            </Link>
            <Link
              href="/me"
              className="grid h-10 w-10 place-items-center rounded-full bg-brand text-[13px] font-extrabold text-white shadow-sm"
              aria-label={tn("me")}
            >
              {initials}
            </Link>
          </span>
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-2 lg:hidden">
          <HatSwitcher hats={hats} current={chosen} layout="row" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-2 pb-28 lg:max-w-5xl lg:px-8 lg:pb-12 print:max-w-none print:p-0">
        {children}
      </main>
      <BottomNav items={nav.bar} />
      <UsageTracker />
    </div>
  );
}
