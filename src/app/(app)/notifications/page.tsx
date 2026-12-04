import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { noteTarget, noteText, type Note } from "@/lib/notification-text";

// The latest 100 notifications; opening the page marks them as read.
export default async function NotificationsPage() {
  const t = await getTranslations("notifications");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data } = await supabase.from("notification").select("id, kind, payload, read_at, created_at").order("created_at", { ascending: false }).limit(100);
  const list = (data ?? []) as Note[];
  if (list.some((n) => !n.read_at)) await supabase.rpc("mark_notifications_read");
  const d = (v: unknown) => (v ? format.dateTime(new Date(String(v)), { dateStyle: "medium" }) : "");

  const text = (n: Note) => noteText(t, d, n);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {!list.length ? (
        <p className="card text-slate-600">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((n) => (
            <li key={n.id}>
              <Link href={noteTarget(n)} className={`card flex flex-col gap-0.5 hover:border-brand ${n.read_at ? "" : "border-brand bg-blue-50"}`}>
                <span className="text-sm">{text(n)}</span>
                <span className="text-xs text-slate-500">{format.relativeTime(new Date(n.created_at))}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">
        {t("help")}{" "}
        <Link href="/more#notifications" className="text-brand hover:underline">
          {t("settings")}
        </Link>
      </p>
    </div>
  );
}
