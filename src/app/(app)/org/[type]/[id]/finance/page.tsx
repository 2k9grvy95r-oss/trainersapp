import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { bookYear, isOrgType } from "@/lib/club";
import { booksUrl, membersUrl } from "@/lib/books";
import { MembersCloud } from "@/components/members-cloud";
import { dayDate, euro, todayBrussels } from "@/lib/volunteer";
import {
  addCategory,
  addEntry,
  addFeePlan,
  addFees,
  addFeesByTag,
  decideClaim,
  defaultCategories,
  deleteCategory,
  deleteClaim,
  deleteEntry,
  deleteFee,
  remindFees,
  saveBudget,
  saveFinSetting,
  setFeePaid,
  submitClaim,
} from "../../../../club/actions";
import { addFeesByStatus } from "../../../../club/member-actions";
import { MEMBERSHIPS } from "@/lib/member-status";

const TABS = ["overview", "journal", "budget", "fees", "claims", "settlement"] as const;

type Category = { id: string; name: string; kind: "income" | "expense"; budget: number | null; actual: number };
type Overview = {
  from: string; to: string; categories: Category[];
  uncategorised: { income: number; expense: number }; balance: { bank: number; cash: number };
};
type Entry = {
  id: string; entry_date: string; description: string; kind: "income" | "expense"; amount_cents: number;
  account: string; category_id: string | null; document_url: string | null; volunteer_event_id: string | null;
};
type Claim = {
  id: string; user_id: string; name: string; claim_date: string; description: string; amount_cents: number;
  iban: string | null; document_url: string | null; status: string;
};

// Finances of a club, wing or federation: overview, journal, budget, fees, expense notes, settlements.
export default async function FinancePage({ params, searchParams }: PageProps<"/org/[type]/[id]/finance">) {
  const { type, id } = await params;
  if (!isOrgType(type)) notFound();
  const sp = await searchParams;
  const path = `/org/${type}/${id}/finance`;
  const asked = await pickTab(sp, path, TABS);
  const t = await getTranslations("finance");
  const tm = await getTranslations("members");
  const ts = await getTranslations("memberStatus");
  const tg = await getTranslations("money");
  const tc = await getTranslations("clubHub");
  const ty = await getTranslations("clubYear");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const today = todayBrussels();

  const [{ data: name }, { data: board }, { data: money }, { data: setting }, cloud, members] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("org_is_board", { p_type: type, p_org: id }),
    supabase.rpc("org_can_money", { p_type: type, p_org: id }),
    supabase.from("fin_setting").select("year_start_month, opening_bank_cents, opening_cash_cents").eq("org_type", type).eq("org_id", id).maybeSingle(),
    booksUrl(supabase, type, id),
    type === "club" ? membersUrl(supabase, id) : null,
  ]);
  if (!name) notFound();
  // Kept in the club's Nextcloud: here only the fees, and handing in an expense note.
  const tab = cloud && asked !== "fees" && asked !== "claims" ? null : asked;
  const startMonth = setting?.year_start_month ?? 7;
  const year = Number(typeof sp.year === "string" ? sp.year : bookYear(today, startMonth)) || bookYear(today, startMonth);
  const yearLabel = startMonth === 1 ? String(year) : `${year}-${year + 1}`;
  const eur = (c: number | null | undefined) => euro(c ?? 0, locale);
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const back = (name: string) => <input type="hidden" name="back" value={`${path}?tab=${name}&year=${year}`} />;
  const orgFields = (
    <>
      <input type="hidden" name="org_type" value={type} />
      <input type="hidden" name="org_id" value={id} />
    </>
  );
  const effectiveTab = board ? tab : "claims";

  const [{ data: ov }, { data: entries }, { data: claims }, { data: plans }, { data: fees }, { data: events }] = await Promise.all([
    board && !cloud && (!tab || tab === "overview" || tab === "budget" || tab === "journal" || tab === "claims")
      ? supabase.rpc("fin_overview", { p_type: type, p_org: id, p_year: year })
      : Promise.resolve({ data: null }),
    board && tab === "journal"
      ? supabase.from("fin_entry").select("id, entry_date, description, kind, amount_cents, account, category_id, document_url, volunteer_event_id")
          .eq("org_type", type).eq("org_id", id).order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(300)
      : Promise.resolve({ data: null }),
    effectiveTab === "claims" || !tab ? supabase.rpc("expense_claims", { p_type: type, p_org: id }) : Promise.resolve({ data: null }),
    board && type === "club" && tab === "fees" ? supabase.from("fee_plan").select("id, season, name, amount_cents, due_date").eq("club_id", id).order("season", { ascending: false }).order("name") : Promise.resolve({ data: null }),
    board && type === "club" && tab === "fees"
      ? supabase.from("member_fee").select("id, plan_id, player_id, amount_cents, paid_cents, reference, paid_at, reminded_at, player:player_id(first_name, last_name)").eq("club_id", id)
      : Promise.resolve({ data: null }),
    board && type === "club" && (tab === "settlement" || tab === "journal")
      ? supabase.from("volunteer_event").select("id, title, starts_on").eq("club_id", id).eq("is_template", false).order("starts_on", { ascending: false }).limit(30)
      : Promise.resolve({ data: null }),
  ]);
  const overview = ov as Overview | null;
  const cats = overview?.categories ?? [];
  const claimList = ((claims ?? []) as Claim[]).filter((c) => !cloud || c.user_id === user.id);
  const openClaims = claimList.filter((c) => c.status === "submitted" || c.status === "approved").length;
  const income = cats.filter((c) => c.kind === "income").reduce((s, c) => s + c.actual, 0) + (overview?.uncategorised.income ?? 0);
  const expense = cats.filter((c) => c.kind === "expense").reduce((s, c) => s + c.actual, 0) + (overview?.uncategorised.expense ?? 0);
  const yearNav = (tabName: string) => (
    <div className="flex items-center justify-between text-sm">
      <Link href={`${path}?tab=${tabName}&year=${year - 1}`} className="chip">← {year - 1}</Link>
      <span className="font-medium">{t("bookYear", { year: yearLabel })}</span>
      <Link href={`${path}?tab=${tabName}&year=${year + 1}`} className="chip">{year + 1} →</Link>
    </div>
  );

  // Settlement of one event (?event=).
  const settleId = typeof sp.event === "string" ? sp.event : null;
  const { data: settlement } =
    tab === "settlement" && settleId ? await supabase.rpc("event_settlement", { p_event: settleId }) : { data: null };
  const settle = settlement as { orders_paid: number; orders_open: number; orders: number; income: number; expense: number;
    entries: { date: string; description: string; kind: string; amount: number }[] } | null;

  // Players of the club for fees.
  const { data: clubPlayers } =
    board && type === "club" && tab === "fees"
      ? await supabase.from("player").select("id, first_name, last_name, birth_date").eq("club_id", id).eq("active", true).is("deleted_at", null).order("last_name")
      : { data: null };
  const { data: attestReady } =
    money && type === "club" && tab === "fees" ? await supabase.from("club_attest").select("club_id").eq("club_id", id).not("signature", "is", null).maybeSingle() : { data: null };
  // Tags (Leden > Tags) to charge a fee to a whole group at once.
  const { data: feeTags } =
    board && type === "club" && tab === "fees" ? await supabase.from("club_tag").select("id, name").eq("club_id", id).order("name") : { data: null };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{tc("finance")}</h1>
        <p className="page-sub">{name}</p>
      </div>
      <TabBack href={tab && board ? path : "/club"} label={tab && board ? tc("finance") : tc("title")} tab={tab} />
      <Flash msg={sp.msg} />

      {!tab && board && cloud && (
        <>
          <section className="card flex flex-col gap-3">
            <h2 className="section-title">{t("cloudTitle")}</h2>
            <p className="text-sm">{t(members ? "cloudHelpMembers" : "cloudHelp")}</p>
            <a href={cloud} target="_blank" rel="noopener noreferrer" className="btn-primary self-start">{t("cloudOpen")}</a>
          </section>
          <Tiles
            items={[
              type === "club" && { href: `${path}?tab=fees`, title: t("fees"), sub: t("feesSub"), icon: "tag", tone: "amber" },
              { href: `${path}?tab=claims`, title: t("myClaims"), sub: t("cloudClaimSub"), icon: "copy", tone: "slate" },
              type === "club" && money && { href: `/club/${id}/attest`, title: ty("attest"), sub: ty("attestSub"), icon: "shield", tone: "violet" },
              { href: `/org/${type}/${id}/sponsors`, title: tg("sponsors"), sub: tg("sponsorsSub"), icon: "star", tone: "amber" },
              { href: `/org/${type}/${id}/material`, title: tg("material"), sub: tg("materialSub"), icon: "list", tone: "slate" },
            ]}
          />
        </>
      )}

      {!tab && board && !cloud && (
        <>
          <section className="hero grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs opacity-70">{t("bank")}</div>
              <div className="text-2xl font-bold">{eur(overview?.balance.bank)}</div>
            </div>
            <div>
              <div className="text-xs opacity-70">{t("cash")}</div>
              <div className="text-2xl font-bold">{eur(overview?.balance.cash)}</div>
            </div>
            <div className="col-span-2 text-xs opacity-80">{t("yearResult", { year: yearLabel, income: eur(income), expense: eur(expense) })}</div>
          </section>
          <Tiles
            items={[
              { href: `${path}?tab=overview`, title: t("overview"), sub: t("overviewSub"), icon: "chart", tone: "teal" },
              { href: `${path}?tab=journal`, title: t("journal"), sub: t("journalSub"), icon: "list", tone: "blue" },
              { href: `${path}?tab=budget`, title: t("budget"), sub: t("budgetSub"), icon: "target", tone: "violet" },
              type === "club" && { href: `${path}?tab=fees`, title: t("fees"), sub: t("feesSub"), icon: "tag", tone: "amber" },
              { href: `${path}?tab=claims`, title: t("claims"), sub: openClaims ? t("openClaims", { count: openClaims }) : t("claimsSub"), icon: "copy", tone: openClaims ? "rose" : "slate", badge: openClaims },
              type === "club" && { href: `${path}?tab=settlement`, title: t("settlement"), sub: t("settlementSub"), icon: "trophy", tone: "slate" },
              money && { href: `/org/${type}/${id}/bank`, title: tg("bank"), sub: tg("bankSub"), icon: "sync", tone: "teal" },
              { href: `/org/${type}/${id}/till`, title: ty("till"), sub: ty("tillSub"), icon: "chart", tone: "blue" },
              type === "club" && money && { href: `/club/${id}/attest`, title: ty("attest"), sub: ty("attestSub"), icon: "shield", tone: "violet" },
              { href: `/org/${type}/${id}/sponsors`, title: tg("sponsors"), sub: tg("sponsorsSub"), icon: "star", tone: "amber" },
              { href: `/org/${type}/${id}/material`, title: tg("material"), sub: tg("materialSub"), icon: "list", tone: "slate" },
            ]}
          />
        </>
      )}

      {effectiveTab === "overview" && overview && (
        <>
          {yearNav("overview")}
          {cats.length === 0 ? (
            <p className="card text-sm text-slate-600">{t("noCategories")} <Link href={`${path}?tab=budget`} className="text-brand">{t("budget")}</Link></p>
          ) : (
            (["income", "expense"] as const).map((k) => (
              <section key={k} className="card flex flex-col gap-2 text-sm">
                <h2 className="font-semibold">{t(k)}</h2>
                <table>
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-1">{t("category")}</th>
                      <th className="py-1 text-right">{t("budgeted")}</th>
                      <th className="py-1 text-right">{t("actual")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cats.filter((c) => c.kind === k).map((c) => {
                      const over = c.budget != null && (k === "expense" ? c.actual > c.budget : c.actual < c.budget);
                      return (
                        <tr key={c.id} className="border-t border-slate-100">
                          <td className="py-1">{c.name}</td>
                          <td className="py-1 text-right text-slate-500">{c.budget != null ? eur(c.budget) : "–"}</td>
                          <td className={`py-1 text-right font-medium ${over && k === "expense" ? "text-red-700" : ""}`}>{eur(c.actual)}</td>
                        </tr>
                      );
                    })}
                    {overview.uncategorised[k] > 0 && (
                      <tr className="border-t border-slate-100 text-slate-500">
                        <td className="py-1">{t("uncategorised")}</td>
                        <td />
                        <td className="py-1 text-right">{eur(overview.uncategorised[k])}</td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 font-semibold">
                      <td className="py-1">{t("total")}</td>
                      <td className="py-1 text-right">{eur(cats.filter((c) => c.kind === k).reduce((s, c) => s + (c.budget ?? 0), 0))}</td>
                      <td className="py-1 text-right">{eur(k === "income" ? income : expense)}</td>
                    </tr>
                  </tfoot>
                </table>
              </section>
            ))
          )}
          <p className="card text-sm font-semibold">{t("result")}: {eur(income - expense)}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`${path}/year?year=${year}`} className="btn-secondary">{t("yearReport")}</Link>
            <a href={`${path}/export?year=${year}`} className="btn-secondary" download>{t("exportExcel")}</a>
          </div>
        </>
      )}

      {effectiveTab === "journal" && (
        <>
          <a href={`${path}/export?year=${year}`} className="btn-secondary self-start" download>{t("exportExcel")} ({yearLabel})</a>
          {money && (
            <form action={addEntry} className="card flex flex-col gap-2 text-sm">
              {orgFields}
              {back("journal")}
              <h2 className="font-semibold">{t("newEntry")}</h2>
              <div className="flex flex-wrap gap-2">
                <input name="entry_date" type="date" required className="input" defaultValue={today} aria-label={t("date")} />
                <select name="kind" className="input" aria-label={t("kind")}>
                  <option value="expense">{t("expense")}</option>
                  <option value="income">{t("income")}</option>
                </select>
                <input name="amount" required inputMode="decimal" className="input w-28" placeholder="0,00" aria-label={t("amount")} />
                <select name="account" className="input" aria-label={t("account")}>
                  <option value="bank">{t("bank")}</option>
                  <option value="cash">{t("cash")}</option>
                </select>
              </div>
              <input name="description" required className="input" placeholder={t("description")} aria-label={t("description")} />
              <div className="flex flex-wrap gap-2">
                <select name="category_id" className="input flex-1" aria-label={t("category")}>
                  <option value="">{t("category")}…</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>{t(c.kind)}: {c.name}</option>
                  ))}
                </select>
                {type === "club" && (
                  <select name="volunteer_event_id" className="input flex-1" aria-label={t("event")}>
                    <option value="">{t("event")}…</option>
                    {((events ?? []) as { id: string; title: string }[]).map((e) => (
                      <option key={e.id} value={e.id}>{e.title}</option>
                    ))}
                  </select>
                )}
              </div>
              <input name="document_url" className="input" placeholder={t("documentUrl")} aria-label={t("documentUrl")} />
              <button className="btn-primary self-start">{t("add")}</button>
            </form>
          )}
          <section className="card flex flex-col gap-1 text-sm">
            <h2 className="font-semibold">{t("journal")}</h2>
            <ul className="flex flex-col divide-y divide-slate-100">
              {((entries ?? []) as Entry[]).map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-2 py-2">
                  <div>
                    <div>{e.description}</div>
                    <div className="text-xs text-slate-500">
                      {day(e.entry_date)} · {t(e.account)} · {cats.find((c) => c.id === e.category_id)?.name ?? t("uncategorised")}
                      {e.document_url && (<> · <a href={e.document_url} target="_blank" rel="noopener noreferrer" className="text-brand">{t("document")}</a></>)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`whitespace-nowrap font-medium ${e.kind === "income" ? "text-emerald-700" : "text-red-700"}`}>
                      {e.kind === "income" ? "+" : "−"}{eur(e.amount_cents)}
                    </span>
                    {money && (
                      <form action={deleteEntry} data-confirm>
                        <input type="hidden" name="id" value={e.id} />
                        {back("journal")}
                        <button className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!entries?.length && <p className="text-slate-600">{t("noEntries")}</p>}
          </section>
        </>
      )}

      {effectiveTab === "budget" && (
        <>
          {yearNav("budget")}
          {cats.length === 0 && money && (
            <form action={defaultCategories} className="card flex flex-col gap-2 text-sm">
              {orgFields}
              {back("budget")}
              <p>{t("defaultCategoriesHelp")}</p>
              <button className="btn-primary self-start">{t("defaultCategories")}</button>
            </form>
          )}
          {cats.length > 0 && (
            <form action={saveBudget} className="card flex flex-col gap-2 text-sm">
              {back("budget")}
              <input type="hidden" name="year" value={year} />
              <h2 className="font-semibold">{t("budgetFor", { year: yearLabel })}</h2>
              {(["income", "expense"] as const).map((k) => (
                <fieldset key={k} className="flex flex-col gap-1">
                  <legend className="label">{t(k)}</legend>
                  {cats.filter((c) => c.kind === k).map((c) => (
                    <div key={c.id} className="flex items-center gap-2">
                      <span className="flex-1">{c.name}</span>
                      <input name={`budget:${c.id}`} inputMode="decimal" disabled={!money} className="input w-28 py-1 text-right"
                        defaultValue={c.budget != null ? (c.budget / 100).toFixed(2).replace(".", ",") : ""} aria-label={c.name} />
                      {money && (
                        <button data-confirm formAction={deleteCategory} name="id" value={c.id} className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                      )}
                    </div>
                  ))}
                </fieldset>
              ))}
              {money && <button className="btn-primary self-start">{t("save")}</button>}
            </form>
          )}
          {money && (
            <>
              <form action={addCategory} className="card flex flex-wrap items-end gap-2 text-sm">
                {orgFields}
                {back("budget")}
                <label className="flex flex-1 flex-col gap-1">
                  <span className="label">{t("newCategory")}</span>
                  <input name="name" required className="input" />
                </label>
                <select name="kind" className="input" aria-label={t("kind")}>
                  <option value="expense">{t("expense")}</option>
                  <option value="income">{t("income")}</option>
                </select>
                <button className="btn-secondary">{t("add")}</button>
              </form>
              <form action={saveFinSetting} className="card flex flex-col gap-2 text-sm">
                {orgFields}
                {back("budget")}
                <h2 className="font-semibold">{t("settings")}</h2>
                <label className="flex items-center gap-2">
                  <span className="flex-1">{t("yearStart")}</span>
                  <select name="year_start_month" className="input w-40" defaultValue={startMonth}>
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>{format.dateTime(new Date(Date.UTC(2024, i, 15)), { month: "long", timeZone: "UTC" })}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <span className="flex-1">{t("openingBank")}</span>
                  <input name="opening_bank" inputMode="decimal" className="input w-32 text-right" defaultValue={((setting?.opening_bank_cents ?? 0) / 100).toFixed(2).replace(".", ",")} />
                </label>
                <label className="flex items-center gap-2">
                  <span className="flex-1">{t("openingCash")}</span>
                  <input name="opening_cash" inputMode="decimal" className="input w-32 text-right" defaultValue={((setting?.opening_cash_cents ?? 0) / 100).toFixed(2).replace(".", ",")} />
                </label>
                <button className="btn-secondary self-start">{t("save")}</button>
              </form>
            </>
          )}
        </>
      )}

      {effectiveTab === "fees" && type === "club" && (
        <>
          {members && <MembersCloud url={members} />}
          {!members && <p className="text-xs text-slate-500">{t("feesHelp")} <Link href={`/volunteer/club/${id}?tab=account`} className="text-brand">{t("bankAccount")}</Link></p>}
          {((plans ?? []) as { id: string; season: string; name: string; amount_cents: number; due_date: string | null }[]).map((plan) => {
            const rows = ((fees ?? []) as unknown as { id: string; plan_id: string; player_id: string; amount_cents: number; paid_cents: number; reference: string; paid_at: string | null; reminded_at: string | null; player: { first_name: string; last_name: string } | null }[])
              .filter((f) => f.plan_id === plan.id)
              .sort((a, b) => Number(!!a.paid_at) - Number(!!b.paid_at) || (a.player?.last_name ?? "").localeCompare(b.player?.last_name ?? ""));
            const has = new Set(rows.map((r) => r.player_id));
            const paid = rows.filter((r) => r.paid_at).length;
            const reminded = rows.map((r) => (r.paid_at ? "" : (r.reminded_at ?? ""))).sort().at(-1);
            return (
              <section key={plan.id} className="card flex flex-col gap-2 text-sm">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">{plan.name} {plan.season}</h2>
                  <span>{eur(plan.amount_cents)}</span>
                </div>
                <div className="text-xs text-slate-500">{t("feesPaid", { paid, total: rows.length })}{plan.due_date ? ` · ${t("dueOn", { date: day(plan.due_date) })}` : ""}</div>
                <ul className="flex flex-col divide-y divide-slate-100">
                  {rows.map((f) => {
                    const pname = f.player ? `${f.player.first_name} ${f.player.last_name}` : "?";
                    return (
                      <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                        <span>
                          {pname} <span className="font-mono text-xs text-slate-500">{f.reference}</span>
                          {f.paid_cents > 0 && f.paid_cents !== f.amount_cents && (
                            <span className="block text-xs font-medium text-amber-700">{t("partPaid", { paid: eur(f.paid_cents), total: eur(f.amount_cents) })}</span>
                          )}
                        </span>
                        {money && members && <span className="flex items-center gap-2">
                          <span className={`chip text-xs ${f.paid_at ? "bg-emerald-600 text-white" : ""}`}>{f.paid_at ? t("paid") : t("notPaid")}</span>
                          {f.paid_at && attestReady && <Link href={`/club/fees/${f.id}/attest`} className="text-xs text-brand hover:underline" aria-label={ty("attestOf", { name: pname })}>{ty("attestShort")}</Link>}
                        </span>}
                        {money && !members && (
                          <span className="flex items-center gap-2">
                            <form action={setFeePaid}>
                              <input type="hidden" name="id" value={f.id} />
                              <input type="hidden" name="paid" value={f.paid_at ? "0" : "1"} />
                              {back("fees")}
                              <button className={`chip text-xs ${f.paid_at ? "bg-emerald-600 text-white" : ""}`}>{f.paid_at ? t("paid") : t("markPaid")}</button>
                            </form>
                            {f.paid_at && attestReady && <Link href={`/club/fees/${f.id}/attest`} className="text-xs text-brand hover:underline" aria-label={ty("attestOf", { name: pname })}>{ty("attestShort")}</Link>}
                            {!f.paid_at && !f.paid_cents && (
                              <form action={deleteFee} data-confirm>
                                <input type="hidden" name="id" value={f.id} />
                                {back("fees")}
                                <button className="text-xs text-red-700" aria-label={t("remove")}>×</button>
                              </form>
                            )}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {money && paid < rows.length && (
                  <form action={remindFees} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="plan_id" value={plan.id} />
                    {back("fees")}
                    <button className="btn-secondary">{t("remindFees")}</button>
                    <span className="text-xs text-slate-500">
                      {reminded ? t("remindedOn", { date: format.dateTime(new Date(reminded), { day: "numeric", month: "short" }) }) : t("remindHelp")}
                    </span>
                  </form>
                )}
                {money && !members && (
                  <details>
                    <summary className="cursor-pointer text-brand">{t("addPlayers")}</summary>
                    <form action={addFees} className="mt-2 flex flex-col gap-2">
                      <input type="hidden" name="plan_id" value={plan.id} />
                      {back("fees")}
                      <div className="grid max-h-72 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                        {((clubPlayers ?? []) as { id: string; first_name: string; last_name: string }[]).filter((p) => !has.has(p.id)).map((p) => (
                          <label key={p.id} className="flex items-center gap-2">
                            <input type="checkbox" name="player" value={p.id} /> {p.first_name} {p.last_name}
                          </label>
                        ))}
                      </div>
                      <button className="btn-primary self-start">{t("add")}</button>
                    </form>
                    <form action={addFeesByStatus} className="mt-2 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="plan_id" value={plan.id} />
                      {back("fees")}
                      <select name="status" className="input flex-1 py-1" aria-label={ts("byStatus")}>
                        {MEMBERSHIPS.map((m) => <option key={m} value={m}>{ts("byStatusOption", { status: ts(m) })}</option>)}
                      </select>
                      <button className="btn-secondary">{t("add")}</button>
                    </form>
                    {(feeTags ?? []).length > 0 && (
                      <form action={addFeesByTag} className="mt-2 flex flex-wrap items-center gap-2">
                        <input type="hidden" name="plan_id" value={plan.id} />
                        {back("fees")}
                        <select name="tag_id" className="input flex-1 py-1" aria-label={tm("byTag")}>
                          {(feeTags ?? []).map((tag) => <option key={tag.id} value={tag.id}>{tm("byTagOption", { tag: tag.name })}</option>)}
                        </select>
                        <button className="btn-secondary">{t("add")}</button>
                      </form>
                    )}
                  </details>
                )}
              </section>
            );
          })}
          {money && !members && (
            <form action={addFeePlan} className="card flex flex-wrap items-end gap-2 text-sm">
              <input type="hidden" name="club_id" value={id} />
              {back("fees")}
              <label className="flex flex-col gap-1">
                <span className="label">{t("season")}</span>
                <input name="season" required className="input w-28" defaultValue={`${bookYear(today)}-${bookYear(today) + 1}`} />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="label">{t("feeName")}</span>
                <input name="name" required className="input" placeholder={t("feeNamePlaceholder")} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="label">{t("amount")}</span>
                <input name="amount" required inputMode="decimal" className="input w-24" placeholder="120,00" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="label">{t("dueDate")}</span>
                <input name="due_date" type="date" className="input" />
              </label>
              <button className="btn-primary">{t("add")}</button>
            </form>
          )}
        </>
      )}

      {effectiveTab === "claims" && (
        <>
          <form action={submitClaim} className="card flex flex-col gap-2 text-sm">
            {orgFields}
            {back("claims")}
            <h2 className="font-semibold">{t("newClaim")}</h2>
            <p className="text-xs text-slate-500">{t("claimHelp")}</p>
            {board && cloud && <p className="text-xs text-slate-500">{t("cloudClaims")} <a href={cloud} target="_blank" rel="noopener noreferrer" className="text-brand">{t("cloudOpen")}</a></p>}
            <div className="flex flex-wrap gap-2">
              <input name="claim_date" type="date" className="input" defaultValue={today} aria-label={t("date")} />
              <input name="amount" required inputMode="decimal" className="input w-28" placeholder="0,00" aria-label={t("amount")} />
              <input name="iban" className="input flex-1" placeholder="IBAN" aria-label="IBAN" />
            </div>
            <input name="description" required className="input" placeholder={t("claimDescription")} aria-label={t("description")} />
            <input name="document_url" className="input" placeholder={t("documentUrl")} aria-label={t("documentUrl")} />
            <button className="btn-primary self-start">{t("submitClaim")}</button>
          </form>
          <section className="card flex flex-col gap-1 text-sm">
            <h2 className="font-semibold">{board && !cloud ? t("claims") : t("myClaims")}</h2>
            <ul className="flex flex-col divide-y divide-slate-100">
              {claimList.map((c) => (
                <li key={c.id} className="flex flex-col gap-1 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span>{c.description}</span>
                    <span className="font-medium">{eur(c.amount_cents)}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {c.name} · {day(c.claim_date)}{c.iban ? ` · ${c.iban}` : ""} · <span className="font-medium">{t(`claim_${c.status}`)}</span>
                    {c.document_url && (<> · <a href={c.document_url} target="_blank" rel="noopener noreferrer" className="text-brand">{t("document")}</a></>)}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {money && !cloud && c.status !== "paid" &&
                      (["approved", "rejected", "paid"] as const).filter((s) => s !== c.status).map((s) => (
                        <form key={s} action={decideClaim}>
                          <input type="hidden" name="id" value={c.id} />
                          <input type="hidden" name="status" value={s} />
                          {s === "paid" && <input type="hidden" name="category_id" value={cats.find((x) => x.kind === "expense" && /ander/i.test(x.name))?.id ?? ""} />}
                          {back("claims")}
                          <button className="chip text-xs">{t(`do_${s}`)}</button>
                        </form>
                      ))}
                    {((c.user_id === user.id && c.status === "submitted") || (money && !cloud && c.status !== "paid")) && (
                      <form action={deleteClaim} data-confirm>
                        <input type="hidden" name="id" value={c.id} />
                        {back("claims")}
                        <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!claimList.length && <p className="text-slate-600">{t("noClaims")}</p>}
          </section>
        </>
      )}

      {effectiveTab === "settlement" && type === "club" && (
        <>
          <section className="card flex flex-col gap-1 text-sm">
            <h2 className="font-semibold">{t("settlement")}</h2>
            <p className="text-xs text-slate-500">{t("settlementHelp")}</p>
            <ul className="flex flex-col divide-y divide-slate-100">
              {((events ?? []) as { id: string; title: string; starts_on: string }[]).map((e) => (
                <li key={e.id} className="py-1">
                  <Link href={`${path}?tab=settlement&event=${e.id}`} className={`hover:text-brand ${settleId === e.id ? "font-semibold" : ""}`}>
                    {e.title} <span className="text-xs text-slate-500">{day(e.starts_on)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          {settle && (
            <section className="card flex flex-col gap-1 text-sm">
              <div className="flex justify-between"><span>{t("ordersPaid", { count: settle.orders })}</span><span>{eur(settle.orders_paid)}</span></div>
              <div className="flex justify-between text-slate-500"><span>{t("ordersOpen")}</span><span>{eur(settle.orders_open)}</span></div>
              <div className="flex justify-between"><span>{t("otherIncome")}</span><span>{eur(settle.income)}</span></div>
              <div className="flex justify-between"><span>{t("expense")}</span><span>−{eur(settle.expense)}</span></div>
              <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold">
                <span>{t("result")}</span><span>{eur(settle.orders_paid + settle.income - settle.expense)}</span>
              </div>
              <ul className="mt-2 text-xs text-slate-600">
                {settle.entries.map((e, i) => (
                  <li key={i}>{day(e.date)} · {e.description} · {e.kind === "income" ? "+" : "−"}{eur(e.amount)}</li>
                ))}
              </ul>
              <p className="text-xs text-slate-500">{t("settlementNote")}</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
