import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { dayDate, euro } from "@/lib/volunteer";
import { placeOrder } from "./actions";

type Form = {
  title: string; details: string | null; info: string | null; starts_on: string; ends_on: string; open: boolean;
  club: string; iban: string | null; account_name: string;
  items: { id: string; name: string; price_cents: number }[];
  shifts: { id: string; label: string }[];
};

// Public order form for an eat day: menu, shift and quantities. Payment by bank transfer
// with the structured message the app gives; the club marks it paid.
export default async function OrderPage({ params, searchParams }: PageProps<"/order/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const t = await getTranslations("volunteer");
  const format = await getFormatter();
  const locale = await getLocale();
  const supabase = await createClient();
  const { data } = /^[0-9a-f-]{36}$/.test(token) ? await supabase.rpc("order_form", { p_token: token }) : { data: null };
  const form = data as Form | null;
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const ref = typeof sp.ref === "string" ? sp.ref : null;
  const total = Number(typeof sp.total === "string" ? sp.total : 0);

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      {!form ? (
        <p className="card text-slate-700">{t("orderInvalid")}</p>
      ) : (
        <>
          <div>
            <h1 className="page-title">{form.title}</h1>
            <p className="text-sm text-slate-600">{form.club} · {form.starts_on === form.ends_on ? day(form.starts_on) : `${day(form.starts_on)} – ${day(form.ends_on)}`}</p>
          </div>
          <Flash msg={sp.msg} />
          {ref ? (
            <section className="card flex flex-col gap-2 text-sm">
              <h2 className="font-semibold">{t("orderThanks")}</h2>
              <p>{t("orderTotal", { total: euro(total, locale) })}</p>
              {total > 0 && form.iban && (
                <p>{t("orderPay", { iban: form.iban, name: form.account_name, reference: ref })}</p>
              )}
              {total > 0 && !form.iban && <p>{t("orderPayLater", { reference: ref })}</p>}
              {sp.mail === "1" && <p className="text-xs text-slate-500">{t("orderMailSent")}</p>}
            </section>
          ) : !form.open ? (
            <p className="card text-sm text-slate-700">{t("orderClosedText")}</p>
          ) : (
            <form action={placeOrder} className="card flex flex-col gap-3">
              <input type="hidden" name="token" value={token} />
              {form.details && <p className="whitespace-pre-line text-sm">{form.details}</p>}
              {form.info && <p className="text-sm text-slate-600">{form.info}</p>}
              {form.shifts.length > 0 && (
                <fieldset className="flex flex-col gap-1 text-sm">
                  <legend className="label">{t("orderShift")}</legend>
                  {form.shifts.map((s, i) => (
                    <label key={s.id} className="flex items-center gap-2">
                      <input type="radio" name="shift_id" value={s.id} required defaultChecked={i === 0} /> {s.label}
                    </label>
                  ))}
                </fieldset>
              )}
              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="label">{t("menu")}</legend>
                {form.items.map((i) => (
                  <label key={i.id} className="flex items-center justify-between gap-2">
                    <span>{i.name} <span className="text-xs text-slate-500">{euro(i.price_cents, locale)}</span></span>
                    <input name={`qty:${i.id}`} type="number" min={0} max={99} defaultValue={0} className="input w-20 px-2 py-1" aria-label={i.name} />
                  </label>
                ))}
              </fieldset>
              <label className="flex flex-col gap-1 text-sm">
                <span className="label">{t("name")}</span>
                <input name="name" required className="input" autoComplete="name" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="label">{t("email")}</span>
                <input name="email" type="email" className="input" autoComplete="email" />
                <span className="text-xs text-slate-500">{t("orderEmailHelp")}</span>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="label">{t("phone")}</span>
                <input name="phone" className="input" autoComplete="tel" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="label">{t("orderNote")}</span>
                <input name="note" className="input" placeholder={t("orderNotePlaceholder")} />
              </label>
              <button className="btn-primary self-start">{t("orderSend")}</button>
              <p className="text-xs text-slate-500">{t("orderPrivacy", { club: form.club })}</p>
            </form>
          )}
        </>
      )}
      <LocalePicker />
    </main>
  );
}
