import { getFormatter, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";

// The last entries of a player's audit log (who looked at, changed or exported what).
export async function AuditTrail({ supabase, playerId }: { supabase: SupabaseClient; playerId: string }) {
  const t = await getTranslations("audit");
  const format = await getFormatter();
  const { data } = await supabase
    .from("audit_log")
    .select("id, at, action, actor_label")
    .eq("player_id", playerId)
    .order("at", { ascending: false })
    .limit(25);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{t("title")}</summary>
      {data?.length ? (
        <ul className="mt-2 flex flex-col divide-y divide-slate-100">
          {data.map((e) => (
            <li key={e.id} className="flex justify-between gap-2 py-1">
              <span>
                {t.has(`action.${e.action}`) ? t(`action.${e.action}`) : e.action} · {e.actor_label ?? "—"}
              </span>
              <span className="text-slate-500">{format.dateTime(new Date(e.at), { dateStyle: "short", timeStyle: "short" })}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-slate-600">{t("empty")}</p>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("help")}</p>
    </details>
  );
}
