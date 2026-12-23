import { getLocale, getTranslations } from "next-intl/server";
import { addPartPayment } from "@/app/(app)/club/work-actions";
import { euro } from "@/lib/volunteer";

// For the organiser, next to the "paid" button: what came in so far, and a box for a part paid by hand (e.g. cash).
export async function PartPayment({ kind, id, player, total, paid, back }: {
  kind: "meal" | "apparel" | "camp" | "guest"; id: string; player?: string; total: number; paid: number; back: string;
}) {
  if (total <= 0 || paid >= total) return null;
  const t = await getTranslations("clubExtra");
  const locale = await getLocale();
  return (
    <details className="text-xs">
      <summary className={`cursor-pointer ${paid > 0 ? "font-semibold text-amber-800" : "text-slate-500"}`}>
        {paid > 0 ? t("partPaid", { paid: euro(paid, locale), open: euro(total - paid, locale) }) : t("partAdd")}
      </summary>
      <form action={addPartPayment} className="mt-1 flex items-center gap-1">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        {player && <input type="hidden" name="player_id" value={player} />}
        <input type="hidden" name="back" value={back} />
        <input name="amount" inputMode="decimal" required placeholder="10,00" aria-label={t("partAmount")} className="input w-24 py-1" />
        <button className="btn-secondary py-1 text-xs">{t("partSave")}</button>
      </form>
    </details>
  );
}
