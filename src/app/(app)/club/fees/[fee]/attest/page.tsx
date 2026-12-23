import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { dayDate, euro, todayBrussels } from "@/lib/volunteer";

type Attest = {
  club: string; club_code: string | null; city: string | null; wing: string; wing_name: string; player: string; birth_date: string | null;
  member_number: string | null; plan: string; season: string; amount_cents: number; paid_at: string;
  signer_name: string; signer_role: string | null; place: string | null; signature: string; stamp: string | null;
};

// The attest for the health insurance fund, on paper or as a PDF. The database gives it only after the fee is paid.
export default async function FeeAttestPage({ params }: PageProps<"/club/fees/[fee]/attest">) {
  const { fee } = await params;
  if (!/^[0-9a-f-]{36}$/.test(fee)) notFound();
  const t = await getTranslations("clubYear");
  const tc = await getTranslations("clubHub");
  const te = await getTranslations("clubExtra");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("fee_attest", { p_fee: fee });
  const a = data as Attest | null;
  if (!a) notFound();
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const rows: [string, string | null][] = [
    [t("aMember"), a.player],
    [t("aBirth"), a.birth_date && day(a.birth_date)],
    [t("aNumber"), a.member_number],
    [t("aClub"), [a.club, a.club_code && `(${a.club_code})`].filter(Boolean).join(" ")],
    [t("aFederation"), `${a.wing_name} (${a.wing})`],
    [t("aSport"), t("tableTennis")],
    [t("aFee"), `${a.plan}, ${t("aSeason", { season: a.season })}`],
    [t("aAmount"), euro(a.amount_cents, locale)],
    [t("aPaid"), day(a.paid_at)],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <TabBack href="/club/fees" label={tc("myFees")} tab={null} />
        <PrintButton label={te("print")} />
      </div>
      <p className="text-sm text-slate-600 print:hidden">{t("attestPrintHelp")}</p>
      <article className="card flex flex-col gap-5 text-sm print:border-0 print:p-0 print:shadow-none">
        <h1 className="text-xl font-bold">{t("attestTitle")}</h1>
        <p>{t("attestText", { club: a.club })}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {rows.map(([k, v]) => v && (
            <div key={k} className="contents">
              <dt className="text-slate-600">{k}</dt>
              <dd className="font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="break-inside-avoid">
          <p>{a.place ? t("signedAt", { place: a.place, date: day(todayBrussels()) }) : day(todayBrussels())}</p>
          <div className="mt-2 flex flex-wrap items-end gap-6">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element -- a small picture inside the page itself */}
              <img src={a.signature} alt={t("signature")} className="h-24 object-contain" />
              <p className="font-semibold">{a.signer_name}</p>
              {a.signer_role && <p className="text-slate-600">{a.signer_role}</p>}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small picture inside the page itself */}
            {a.stamp && <img src={a.stamp} alt={t("stamp")} className="h-28 object-contain" />}
          </div>
        </div>
      </article>
    </div>
  );
}
