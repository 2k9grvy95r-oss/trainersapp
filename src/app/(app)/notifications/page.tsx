import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

type Note = { id: string; kind: string; payload: Record<string, string | number | null>; read_at: string | null; created_at: string };

function target(n: Note) {
  const p = n.payload;
  switch (n.kind) {
    case "absence":
      return `/players/${p.player_id}#absences`;
    case "selected":
      return `/matches/${p.event_id}`;
    case "training_cancelled":
      return "/trainings";
    case "join_request":
      return `/groups/${p.group_id}#requests`;
    case "join_approved":
      return "/";
    case "app_error":
      return "/admin#errors";
    case "erasure_requested":
      return `/clubs/${p.club_id}`;
    default:
      return "/privacy";
  }
}

// The latest 100 notifications; opening the page marks them as read.
export default async function NotificationsPage() {
  const t = await getTranslations("notifications");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data } = await supabase.from("notification").select("id, kind, payload, read_at, created_at").order("created_at", { ascending: false }).limit(100);
  const list = (data ?? []) as Note[];
  if (list.some((n) => !n.read_at)) await supabase.rpc("mark_notifications_read");
  const d = (v: unknown) => (v ? format.dateTime(new Date(String(v)), { dateStyle: "medium" }) : "");

  const text = (n: Note) => {
    const p = n.payload;
    const known = ["absence", "selected", "training_cancelled", "erasure_requested", "consent_requested", "consent_expiring", "app_error", "join_request", "join_approved"];
    if (!known.includes(n.kind)) return n.kind;
    return t(`kind.${n.kind}`, {
      player: String(p.player ?? ""),
      from: d(p.from),
      to: d(p.to),
      event: String(p.event ?? ""),
      date: d(p.date),
      group: String(p.group ?? ""),
      requester: String(p.requester ?? ""),
      days: Number(p.days_left ?? 0),
      path: String(p.path ?? "/"),
      message: String(p.message ?? ""),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {!list.length ? (
        <p className="card text-slate-600">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((n) => (
            <li key={n.id}>
              <Link href={target(n)} className={`card flex flex-col gap-0.5 hover:border-brand ${n.read_at ? "" : "border-brand bg-blue-50"}`}>
                <span className="text-sm">{text(n)}</span>
                <span className="text-xs text-slate-500">{format.relativeTime(new Date(n.created_at))}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">{t("help")}</p>
    </div>
  );
}
