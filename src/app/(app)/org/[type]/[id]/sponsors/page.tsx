import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { centsInput } from "@/lib/money";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { bookYear, isOrgType } from "@/lib/club";
import { todayBrussels } from "@/lib/volunteer";
import { deleteDeal, deleteSponsor, saveDeal, saveSponsor } from "../../../money-actions";

type Deal = { id: string; sponsor_id: string; season: string; amount_cents: number; in_kind: string | null; return_service: string | null; status: string; contract_url: string | null };
type Sponsor = { id: string; name: string; contact: string | null; email: string | null; phone: string | null; website: string | null; note: string | null; active: boolean };
const STATUSES = ["proposed", "agreed", "requested", "paid", "cancelled"] as const;

// Sponsoring (as in Ledenbeheer): sponsors and per season what they give and get in return,
// with the status from proposal to paid. Visible to the board.
export default async function SponsorsPage({ params, searchParams }: PageProps<"/org/[type]/[id]/sponsors">) {
  const { type, id } = await params;
  const sp = await searchParams;
  if (!isOrgType(type)) notFound();
  const path = `/org/${type}/${id}/sponsors`;
  const t = await getTranslations("money");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const y = bookYear(todayBrussels());
  const season = `${y}-${y + 1}`;

  const [{ data: name }, { data: board }, { data: sponsorsData }, { data: dealsData }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_is_board", { p_type: type, p_org: id }),
    supabase.from("sponsor").select("id, name, contact, email, phone, website, note, active").eq("org_type", type).eq("org_id", id).order("active", { ascending: false }).order("name"),
    supabase.from("sponsor_deal").select("id, sponsor_id, season, amount_cents, in_kind, return_service, status, contract_url").order("season", { ascending: false }),
  ]);
  if (!name || !board) notFound();
  const sponsors = (sponsorsData ?? []) as Sponsor[];
  const deals = (dealsData ?? []) as Deal[];
  const eur = (c: number) => format.number(c / 100, { style: "currency", currency: "EUR" });
  const thisSeason = deals.filter((d) => d.season === season && d.status !== "cancelled");
  const total = thisSeason.reduce((a, d) => a + d.amount_cents, 0);
  const paid = thisSeason.filter((d) => d.status === "paid").reduce((a, d) => a + d.amount_cents, 0);
  const back = <input type="hidden" name="back" value={path} />;
  const orgFields = (
    <>
      <input type="hidden" name="org_type" value={type} />
      <input type="hidden" name="org_id" value={id} />
    </>
  );

  const dealForm = (sponsorId: string, d?: Deal) => (
    <form key={d?.id ?? `new-${sponsorId}`} action={saveDeal} className="flex flex-col gap-2 border-t border-slate-100 pt-2">
      <input type="hidden" name="sponsor_id" value={sponsorId} />
      {d && <input type="hidden" name="id" value={d.id} />}
      {back}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input name="season" required className="input py-1" defaultValue={d?.season ?? season} aria-label={t("season")} />
        <input name="amount" inputMode="decimal" className="input py-1" defaultValue={centsInput(d?.amount_cents)} placeholder={t("amount")} aria-label={t("amount")} />
        <select name="status" className="input py-1" defaultValue={d?.status ?? "proposed"} aria-label={t("status")}>
          {STATUSES.map((s) => <option key={s} value={s}>{t(`deal_${s}`)}</option>)}
        </select>
      </div>
      <input name="in_kind" className="input py-1" defaultValue={d?.in_kind ?? ""} placeholder={t("inKind")} aria-label={t("inKind")} />
      <input name="return_service" className="input py-1" defaultValue={d?.return_service ?? ""} placeholder={t("returnService")} aria-label={t("returnService")} />
      <input name="contract_url" className="input py-1" defaultValue={d?.contract_url ?? ""} placeholder={t("contractUrl")} aria-label={t("contractUrl")} />
      <div className="flex gap-2">
        <button className="btn-secondary">{d ? t("save") : t("addDeal")}</button>
      </div>
    </form>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("sponsors")}</h1>
        <p className="page-sub">{name as string}</p>
      </div>
      <TabBack href={`/org/${type}/${id}/finance`} label={t("finance")} tab={null} />
      <Flash msg={sp.msg} />
      <section className="hero grid grid-cols-2 gap-2">
        <div><div className="text-xs opacity-80">{t("seasonTotal", { season })}</div><div className="text-2xl font-bold">{eur(total)}</div></div>
        <div><div className="text-xs opacity-80">{t("received")}</div><div className="text-2xl font-bold">{eur(paid)}</div></div>
      </section>

      {sponsors.map((s) => {
        const mine = deals.filter((d) => d.sponsor_id === s.id);
        const current = mine.find((d) => d.season === season);
        return (
          <details key={s.id} className={`card text-sm ${s.active ? "" : "opacity-60"}`}>
            <summary className="flex cursor-pointer items-baseline justify-between gap-2">
              <span className="font-semibold">{s.name}</span>
              <span className="text-xs text-slate-500">{current ? `${eur(current.amount_cents)} · ${t(`deal_${current.status}`)}` : t("noDeal")}</span>
            </summary>
            <div className="mt-2 flex flex-col gap-2">
              <form action={saveSponsor} className="flex flex-col gap-2">
                {orgFields}
                <input type="hidden" name="id" value={s.id} />
                {back}
                <input name="name" required className="input py-1" defaultValue={s.name} aria-label={t("sponsorName")} />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input name="contact" className="input py-1" defaultValue={s.contact ?? ""} placeholder={t("contact")} aria-label={t("contact")} />
                  <input name="email" type="email" className="input py-1" defaultValue={s.email ?? ""} placeholder={t("email")} aria-label={t("email")} />
                  <input name="phone" className="input py-1" defaultValue={s.phone ?? ""} placeholder={t("phone")} aria-label={t("phone")} />
                </div>
                <input name="website" className="input py-1" defaultValue={s.website ?? ""} placeholder={t("website")} aria-label={t("website")} />
                <textarea name="note" rows={2} className="input py-1" defaultValue={s.note ?? ""} placeholder={t("note")} aria-label={t("note")} />
                <label className="flex items-center gap-2">
                  <input type="hidden" name="active" value="off" />
                  <input type="checkbox" name="active" value="on" defaultChecked={s.active} />
                  {t("active")}
                </label>
                <button className="btn-secondary self-start">{t("save")}</button>
              </form>
              <h3 className="label mt-2">{t("deals")}</h3>
              {mine.map((d) => (
                <div key={d.id} className="flex flex-col gap-1">
                  {dealForm(s.id, d)}
                  <form action={deleteDeal} data-confirm className="self-end">
                    <input type="hidden" name="id" value={d.id} />
                    {back}
                    <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                  </form>
                </div>
              ))}
              {dealForm(s.id)}
              <form action={deleteSponsor} data-confirm className="self-end">
                <input type="hidden" name="id" value={s.id} />
                {back}
                <button className="text-xs text-red-700 hover:underline">{t("deleteSponsor")}</button>
              </form>
            </div>
          </details>
        );
      })}

      <form action={saveSponsor} className="card flex flex-col gap-2 text-sm">
        {orgFields}
        {back}
        <h2 className="section-title">{t("newSponsor")}</h2>
        <input name="name" required className="input" placeholder={t("sponsorName")} aria-label={t("sponsorName")} />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input name="contact" className="input" placeholder={t("contact")} aria-label={t("contact")} />
          <input name="email" type="email" className="input" placeholder={t("email")} aria-label={t("email")} />
        </div>
        <button className="btn-primary self-start">{t("add")}</button>
      </form>
    </div>
  );
}
