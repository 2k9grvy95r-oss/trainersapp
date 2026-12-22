import { PartPayment } from "@/components/part-payment";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate, euro } from "@/lib/volunteer";
import { brusselsToday } from "@/lib/live";
import {
  announceApparel,
  deleteApparelItem,
  deleteApparelProject,
  placeApparelOrder,
  saveApparelItem,
  saveApparelProject,
  setApparelOrder,
} from "../../work-actions";

type Item = { id: string; project_id: string; name: string; price_cents: number; sizes: string[]; sort: number };
type Line = { item_id: string; size: string; quantity: number; print_text: string | null };
type Order = {
  id: string; project_id: string; player_id: string; total_cents: number; paid_cents: number; reference: string; paid_at: string | null; delivered_at: string | null;
  apparel_order_line: Line[];
};
type P = { id: string; first_name: string; last_name: string; club_id: string };

// Clothing orders: the club opens an order round (shirts, training suits ...), members order
// per player with sizes and print, and pay with a structured message.
export default async function ApparelPage({ params, searchParams }: PageProps<"/club/[club]/apparel">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/apparel`;
  const t = await getTranslations("work");
  const te = await getTranslations("clubExtra");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase, user } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: projects }, { data: own }, { data: children }, { data: bank }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("apparel_project").select("*").eq("club_id", club).order("created_at", { ascending: false }),
    supabase.from("player").select("id, first_name, last_name, club_id").eq("user_id", user.id).eq("active", true),
    supabase.from("parent_child").select("player:player_id(id, first_name, last_name, club_id)").eq("parent_id", user.id),
    supabase.rpc("club_bank", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const players = [
    ...((own ?? []) as P[]),
    ...((children ?? []) as unknown as { player: P | null }[]).map((c) => c.player).filter((p): p is P => !!p),
  ].filter((p, i, a) => p.club_id === club && a.findIndex((x) => x.id === p.id) === i);
  const projectIds = (projects ?? []).map((p) => p.id);
  const [{ data: itemsData }, { data: ordersData }, { data: names }] = projectIds.length
    ? await Promise.all([
        supabase.from("apparel_item").select("*").in("project_id", projectIds).order("sort").order("name"),
        supabase.from("apparel_order").select("*, apparel_order_line(item_id, size, quantity, print_text)").in("project_id", projectIds),
        admin ? supabase.from("player").select("id, first_name, last_name").eq("club_id", club) : Promise.resolve({ data: [] }),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const items = (itemsData ?? []) as Item[];
  const orders = (ordersData ?? []) as Order[];
  const acct = ((bank ?? []) as { iban: string | null; account_name: string }[])[0];
  const who = (id: string) => {
    const p = [...((names ?? []) as { id: string; first_name: string; last_name: string }[]), ...players].find((x) => x.id === id);
    return p ? `${p.first_name} ${p.last_name}` : "";
  };
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short" });
  const back = <input type="hidden" name="back" value={path} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("apparel")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />
      {!admin && !players.length && <p className="card text-sm text-slate-600">{t("apparelMembersOnly")}</p>}
      {!(projects ?? []).length && <p className="card text-sm text-slate-600">{t("noApparel")}</p>}

      {(projects ?? []).map((pr) => {
        const its = items.filter((i) => i.project_id === pr.id);
        const ords = orders.filter((o) => o.project_id === pr.id);
        const open = pr.open && (!pr.open_until || pr.open_until >= brusselsToday());
        return (
          <section key={pr.id} className="card flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">{pr.title}</h2>
              <span className={`chip ${open ? "bg-emerald-100 text-emerald-800" : ""}`}>
                {open ? (pr.open_until ? t("openUntilDate", { date: day(pr.open_until) }) : t("open")) : t("closed")}
              </span>
            </div>
            {pr.details && <p className="whitespace-pre-line text-slate-700">{pr.details}</p>}
            <ul className="text-slate-700">
              {its.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span>{i.name} · {euro(i.price_cents, locale)}</span>
                  {i.sizes.length > 0 && <span className="text-xs text-slate-500">{i.sizes.join(" ")}</span>}
                  {admin && !ords.length && (
                    <form action={deleteApparelItem} data-confirm>
                      <input type="hidden" name="id" value={i.id} />
                      {back}
                      <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>

            {players.map((p) => {
              const mine = ords.find((o) => o.player_id === p.id);
              return (
                <div key={p.id} className="rounded border border-slate-200 p-2">
                  <div className="mb-1 font-medium">{p.first_name} {p.last_name}</div>
                  {mine && (
                    <p className="mb-2 rounded bg-slate-50 p-2 text-xs">
                      {mine.paid_at
                        ? t("orderPaid", { amount: euro(mine.total_cents, locale) })
                        : t("payOrder", { amount: euro(mine.total_cents - mine.paid_cents, locale), iban: acct?.iban ?? "—", name: acct?.account_name ?? clubRow.name, ref: mine.reference })}
                      {!mine.paid_at && mine.paid_cents > 0 && <span className="block font-semibold">{te("alreadyPaid", { amount: euro(mine.paid_cents, locale) })}</span>}
                    </p>
                  )}
                  {open && !mine?.paid_at && its.length > 0 && (
                    <form action={placeApparelOrder} className="flex flex-col gap-1">
                      <input type="hidden" name="project_id" value={pr.id} />
                      <input type="hidden" name="player_id" value={p.id} />
                      {back}
                      {its.map((i) => {
                        const line = mine?.apparel_order_line.find((l) => l.item_id === i.id);
                        return (
                          <div key={i.id} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="item" value={i.id} />
                            <span className="w-32 truncate">{i.name}</span>
                            <input type="number" name="quantity" min={0} max={50} defaultValue={line?.quantity ?? 0} className="input w-16 py-1" aria-label={t("quantity")} />
                            {i.sizes.length ? (
                              <select name="size" defaultValue={line?.size ?? i.sizes[0]} className="input w-auto py-1" aria-label={t("size")}>
                                {i.sizes.map((s) => <option key={s}>{s}</option>)}
                              </select>
                            ) : (
                              <input type="hidden" name="size" value="" />
                            )}
                            <input name="print" maxLength={30} defaultValue={line?.print_text ?? ""} className="input w-32 py-1" placeholder={t("print")} />
                          </div>
                        );
                      })}
                      <button className="btn-primary self-start">{mine ? t("updateOrder") : t("order")}</button>
                    </form>
                  )}
                </div>
              );
            })}

            {admin && (
              <details>
                <summary className="cursor-pointer font-semibold">{t("ordersOverview", { count: ords.length })}</summary>
                <div className="mt-2 flex flex-col gap-1 text-xs">
                  {its.map((i) => {
                    const bySize = new Map<string, number>();
                    ords.flatMap((o) => o.apparel_order_line).filter((l) => l.item_id === i.id)
                      .forEach((l) => bySize.set(l.size || "–", (bySize.get(l.size || "–") ?? 0) + l.quantity));
                    return bySize.size ? (
                      <div key={i.id}><span className="font-medium">{i.name}:</span> {[...bySize].map(([s, n]) => `${s} ×${n}`).join(", ")}</div>
                    ) : null;
                  })}
                  {ords.map((o) => (
                    <div key={o.id} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1">
                      <span className="font-medium">{who(o.player_id)}</span>
                      <span>{o.apparel_order_line.map((l) => `${l.quantity}× ${items.find((i) => i.id === l.item_id)?.name ?? ""} ${l.size}${l.print_text ? ` "${l.print_text}"` : ""}`).join(", ")}</span>
                      <span>{euro(o.total_cents, locale)}</span>
                      <form action={setApparelOrder}>
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="action" value={o.paid_at ? "unpaid" : "paid"} />
                        {back}
                        <button className={`chip ${o.paid_at ? "bg-emerald-100 text-emerald-800" : ""}`}>{o.paid_at ? t("paid") : t("markPaid")}</button>
                      </form>
                      <PartPayment kind="apparel" id={o.id} total={o.total_cents} paid={o.paid_cents} back={path} />
                      <form action={setApparelOrder}>
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="action" value={o.delivered_at ? "undelivered" : "delivered"} />
                        {back}
                        <button className={`chip ${o.delivered_at ? "bg-emerald-100 text-emerald-800" : ""}`}>{o.delivered_at ? t("delivered") : t("markDelivered")}</button>
                      </form>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {admin && pr.notified_at && (
              <p className="text-xs text-slate-500">{t("membersNotified", { date: format.dateTime(new Date(pr.notified_at), { day: "numeric", month: "short", timeZone: "Europe/Brussels" }) })}</p>
            )}
            {admin && open && !pr.notified_at && (its.length > 0 ? (
              <form action={announceApparel}>
                <input type="hidden" name="id" value={pr.id} />
                {back}
                <button className="btn-primary">{t("notifyMembers")}</button>
              </form>
            ) : (
              <p className="text-xs text-slate-500">{t("notifyHelp")}</p>
            ))}

            {admin && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-brand">{t("manageProject")}</summary>
                <form action={saveApparelItem} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="project_id" value={pr.id} />
                  {back}
                  <input name="name" required maxLength={120} className="input flex-1" placeholder={t("itemName")} />
                  <input name="price" required inputMode="decimal" className="input w-24" placeholder={t("price")} />
                  <input name="sizes" className="input w-40" placeholder={t("sizesPlaceholder")} />
                  <button className="btn-secondary">{t("add")}</button>
                </form>
                <form action={saveApparelProject} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={pr.id} />
                  <input type="hidden" name="club_id" value={club} />
                  <input type="hidden" name="title" value={pr.title} />
                  <input type="hidden" name="details" value={pr.details ?? ""} />
                  <input type="hidden" name="open_until" value={pr.open_until ?? ""} />
                  <input type="hidden" name="open" value={pr.open ? "0" : "1"} />
                  {back}
                  <button className="btn-secondary">{pr.open ? t("closeOrders") : t("reopenOrders")}</button>
                </form>
                {!ords.length && (
                  <form action={deleteApparelProject} data-confirm className="mt-2">
                    <input type="hidden" name="id" value={pr.id} />
                    {back}
                    <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                  </form>
                )}
              </details>
            )}
          </section>
        );
      })}

      {admin && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-semibold">{t("newApparel")}</summary>
          <form action={saveApparelProject} className="mt-2 flex flex-col gap-2">
            <input type="hidden" name="club_id" value={club} />
            {back}
            <input name="title" required maxLength={150} className="input" placeholder={t("apparelPlaceholder")} />
            <textarea name="details" rows={2} maxLength={2000} className="input" placeholder={t("details")} />
            <label className="flex flex-col gap-1">
              <span className="label">{t("openUntil")}</span>
              <input type="date" name="open_until" className="input" />
            </label>
            <button className="btn-primary self-start">{t("create")}</button>
          </form>
        </details>
      )}
    </div>
  );
}
