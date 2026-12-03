import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { contextKey, getCurrentContext } from "@/lib/context";
import { ContextSwitcher } from "@/components/context-switcher";
import { BottomNav } from "@/components/bottom-nav";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");
  const [{ contexts, current }, { data: unread }] = await Promise.all([
    getCurrentContext(supabase, user.id),
    supabase.rpc("unread_notifications"),
  ]);
  const count = Number(unread ?? 0);
  const t = await getTranslations("notifications");

  return (
    <>
      <header className="sticky top-0 z-10 bg-brand text-white print:hidden">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="font-bold">
            Trainersapp
          </Link>
          <span className="flex items-center gap-3">
            <Link
              href="/notifications"
              className="relative text-lg"
              aria-label={`${t("title")}: ${count}`}
            >
              <span aria-hidden>🔔</span>
              {count > 0 && (
                <span className="absolute -top-1 -right-2 rounded-full bg-red-600 px-1.5 text-[10px] font-bold leading-4 text-white">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </Link>
            <ContextSwitcher
              current={current ? contextKey(current) : null}
              options={contexts.map((c) => ({
                key: contextKey(c),
                role: c.role,
                scopeName: c.scope_name,
              }))}
            />
          </span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-4 pb-24 md:pb-8 print:max-w-none print:p-0">
        {children}
      </main>
      <BottomNav />
    </>
  );
}
