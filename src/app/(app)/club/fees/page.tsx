import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { dayDate, euro } from "@/lib/volunteer";

type Fee = {
  id: string; club: string; player: string; plan: string; season: string; amount_cents: number; reference: string;
  due_date: string | null; paid_at: string | null; paid_cents: number; iban: string | null; account_name: string;
  attest: boolean;
};

// My membership fees (and my children's) with the bank account and structured message.
export default async function MyFeesPage() {
  const t = await getTranslations("finance");
  const tc = await getTranslations("clubHub");
  const ty = await getTranslations("clubYear");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("my_fees");
  const fees = (data ?? []) as Fee[];
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{tc("myFees")}</h1>
        <p className="page-sub">{t("myFeesHelp")}</p>
      </div>
      <TabBack href="/club" label={tc("title")} tab={null} />
      {fees.length ? (
        fees.map((f) => (
          <section key={f.id} className={`card flex flex-col gap-1 text-sm ${f.paid_at ? "opacity-70" : ""}`}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{f.plan} {f.season}</span>
              <span className="font-semibold">{euro(f.amount_cents, locale)}</span>
            </div>
            <div className="text-xs text-slate-500">{f.player} · {f.club}</div>
            {f.paid_at ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-emerald-700">{t("paidOn", { date: day(f.paid_at) })}</span>
                {f.attest && <Link href={`/club/fees/${f.id}/attest`} className="btn-secondary py-1">{ty("attestOpen")}</Link>}
              </div>
            ) : (
              <>
                {f.paid_cents > 0 && (
                  <div className="font-medium text-amber-700">
                    {t("partPaid", { paid: euro(f.paid_cents, locale), total: euro(f.amount_cents, locale) })} {t("stillToPay", { amount: euro(f.amount_cents - f.paid_cents, locale) })}
                  </div>
                )}
                {f.due_date && <div className="text-xs text-slate-600">{t("dueOn", { date: day(f.due_date) })}</div>}
                {f.iban ? (
                  <div className="rounded-lg bg-slate-50 p-2">
                    <div>{t("payTo", { iban: f.iban, name: f.account_name })}</div>
                    <div className="font-mono">{f.reference}</div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-600">{t("referenceOnly", { reference: f.reference })}</div>
                )}
              </>
            )}
          </section>
        ))
      ) : (
        <p className="card text-sm text-slate-600">{t("noFees")}</p>
      )}
    </div>
  );
}
