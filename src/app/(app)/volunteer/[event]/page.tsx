import Link from "next/link";
import { PartPayment } from "@/components/part-payment";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site";
import { Flash } from "@/components/flash";
import { TabBack, Tiles } from "@/components/tiles";
import { pickTab } from "@/lib/tabs";
import { addDaysIso, dayDate, euro, todayBrussels, type Board } from "@/lib/volunteer";
import {
  addMenuItem,
  addOrderShift,
  addSlot,
  addTask,
  addTodo,
  assignVolunteer,
  cancelOrder,
  cancelSignup,
  copyEvent,
  deleteEvent,
  removeRow,
  saveEvaluation,
  saveEvent,
  saveNeeds,
  sendCall,
  setOrderPaid,
  setTodoStatus,
  signUp,
} from "../actions";

const TABS = ["event", "tasks", "slots", "roster", "todos", "call", "orders", "evaluation", "copy"] as const;

type Orders = {
  orders: {
    id: string; name: string; email: string | null; phone: string | null; note: string | null; shift: string | null;
    total_cents: number; reference: string; paid: boolean; paid_cents: number; cancelled: boolean; created_at: string;
    lines: { item: string; quantity: number }[] | null;
  }[];
  totals: { shift: string; item: string; quantity: number }[];
};

export default async function VolunteerEventPage({ params, searchParams }: PageProps<"/volunteer/[event]">) {
  const { event: id } = await params;
  const sp = await searchParams;
  const tab = await pickTab(sp, `/volunteer/${id}`, TABS);
  const t = await getTranslations("volunteer");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const site = await siteUrl();
  const today = todayBrussels();

  const { data: ev } = await supabase
    .from("volunteer_event")
    .select("id, club_id, title, details, starts_on, ends_on, is_template, registration_open, allow_when_full, orders_open, order_token, order_info, manager_id, eval_strengths, eval_improvements, prev_strengths, prev_improvements, club(name)")
    .eq("id", id)
    .maybeSingle();
  if (!ev) notFound();
  const { data: boardData } = await supabase.rpc("volunteer_board", { p_event: id });
  const board = (boardData ?? { manage: false, tasks: [], slots: [], needs: [], signups: [] }) as Board;
  const manage = board.manage;
  const { data: canOrders } = await supabase.rpc("can_manage_event_orders", { p_event: id });
  const path = `/volunteer/${id}`;
  const back = (tabName: string) => <input type="hidden" name="back" value={`${path}?tab=${tabName}`} />;
  const hiddenId = <input type="hidden" name="event_id" value={id} />;
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const club = ev.club as unknown as { name: string } | null;

  const need = (slot: string, task: string) => board.needs.find((n) => n.slot === slot && n.task === task)?.needed ?? 0;
  const taken = (slot: string, task: string) => board.signups.filter((s) => s.slot === slot && s.task === task);
  const openPlaces = board.needs.reduce((sum, n) => sum + Math.max(0, n.needed - taken(n.slot, n.task).length), 0);

  // Data per tab (only what the open tab needs).
  const [{ data: todos }, { data: guests }, { data: people }, { data: menu }, { data: shifts }, { data: ordersData }, { data: managers }] =
    await Promise.all([
      manage && (tab === "todos" || !tab)
        ? supabase.from("volunteer_todo").select("id, title, days_before, owner, status, note").eq("event_id", id).order("days_before", { ascending: false }).order("sort")
        : Promise.resolve({ data: null }),
      manage && (tab === "call" || tab === "roster")
        ? supabase.from("volunteer_guest").select("id, name, email").eq("club_id", ev.club_id).order("name")
        : Promise.resolve({ data: null }),
      manage && tab === "roster" ? supabase.rpc("volunteer_people", { p_club: ev.club_id }) : Promise.resolve({ data: null }),
      tab === "orders" ? supabase.from("event_menu_item").select("id, name, price_cents").eq("event_id", id).eq("active", true).order("sort").order("name") : Promise.resolve({ data: null }),
      tab === "orders" ? supabase.from("event_order_shift").select("id, label").eq("event_id", id).order("sort").order("label") : Promise.resolve({ data: null }),
      tab === "orders" && canOrders ? supabase.rpc("event_orders", { p_event: id }) : Promise.resolve({ data: null }),
      manage && tab === "event" ? supabase.rpc("volunteer_people", { p_club: ev.club_id }) : Promise.resolve({ data: null }),
    ]);
  const orders = ordersData as Orders | null;
  const todoList = (todos ?? []) as { id: string; title: string; days_before: number; owner: string | null; status: string; note: string | null }[];
  const lateTodos = todoList.filter((x) => x.status !== "done" && addDaysIso(ev.starts_on, -x.days_before) < today).length;

  const roster = (editable: boolean) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1 pr-2">{t("block")}</th>
            {board.tasks.map((task) => (
              <th key={task.id} className="px-1 py-1">{task.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {board.slots.map((s) => (
            <tr key={s.id} className="border-t border-slate-100 align-top">
              <td className="py-2 pr-2 whitespace-nowrap">
                <div className="font-medium">{day(s.day)}</div>
                <div className="text-xs text-slate-500">{s.from}–{s.to}</div>
              </td>
              {board.tasks.map((task) => {
                const n = need(s.id, task.id);
                const who = taken(s.id, task.id);
                const mine = who.find((w) => w.mine);
                const full = who.length >= n;
                if (editable) {
                  return (
                    <td key={task.id} className="px-1 py-2">
                      <input
                        name={`need:${s.id}:${task.id}`}
                        type="number"
                        min={0}
                        max={99}
                        defaultValue={n || ""}
                        aria-label={`${task.name} ${day(s.day)} ${s.from}`}
                        className="input w-16 px-2 py-1"
                      />
                    </td>
                  );
                }
                if (!n) return <td key={task.id} className="px-1 py-2 text-slate-300">–</td>;
                return (
                  <td key={task.id} className="px-1 py-2">
                    <div className={`rounded-lg px-2 py-1 ${full ? "bg-emerald-50" : "bg-amber-50"}`}>
                      <div className="text-xs font-semibold">{who.length}/{n}</div>
                      <ul className="text-xs text-slate-600">
                        {who.map((w) => (
                          <li key={w.id} className="flex items-center gap-1">
                            <span>{w.name}{w.guest ? " *" : ""}</span>
                            {manage && (
                              <form action={removeRow} data-confirm>
                                <input type="hidden" name="table" value="volunteer_signup" />
                                <input type="hidden" name="id" value={w.id} />
                                <input type="hidden" name="back" value={`${path}?tab=roster`} />
                                <button className="text-red-700" aria-label={t("remove")}>×</button>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                      {!ev.is_template && ev.registration_open && s.day >= today && (
                        mine ? (
                          <form action={cancelSignup}>
                            <input type="hidden" name="signup_id" value={mine.id} />
                            <input type="hidden" name="back" value={path} />
                            <button className="mt-1 text-xs text-red-700 hover:underline">{t("cancel")}</button>
                          </form>
                        ) : (!full || ev.allow_when_full) ? (
                          <form action={signUp}>
                            {hiddenId}
                            <input type="hidden" name="slot_id" value={s.id} />
                            <input type="hidden" name="task_id" value={task.id} />
                            <input type="hidden" name="back" value={path} />
                            <button className="mt-1 rounded bg-ink px-2 py-0.5 text-xs font-semibold text-white">{t("iHelp")}</button>
                          </form>
                        ) : null
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{ev.title}{ev.is_template ? ` (${t("template")})` : ""}</h1>
        <p className="text-sm text-slate-600">
          {club?.name} · {ev.starts_on === ev.ends_on ? day(ev.starts_on) : `${day(ev.starts_on)} – ${day(ev.ends_on)}`}
        </p>
      </div>
      {tab ? <TabBack href={path} label={t("overview")} tab={tab} /> : manage && <Link href={`/volunteer/club/${ev.club_id}`} className="text-sm text-brand">← {t("clubEvents")}</Link>}
      <Flash msg={sp.msg} />

      {!tab && (
        <>
          {ev.details && <p className="card whitespace-pre-line text-sm">{ev.details}</p>}
          {manage && (
            <Tiles
              items={[
                { href: `${path}?tab=event`, title: t("tabEvent"), sub: ev.registration_open ? t("open") : t("closed"), icon: "gear", tone: "slate" },
                { href: `${path}?tab=tasks`, title: t("tabTasks"), sub: t("count", { count: board.tasks.length }), icon: "list", tone: "blue" },
                { href: `${path}?tab=slots`, title: t("tabSlots"), sub: t("count", { count: board.slots.length }), icon: "trainings", tone: "blue" },
                { href: `${path}?tab=roster`, title: t("tabRoster"), sub: t("openPlaces", { count: openPlaces }), icon: "groups", tone: openPlaces ? "amber" : "teal" },
                { href: `${path}?tab=todos`, title: t("tabTodos"), sub: lateTodos ? t("late", { count: lateTodos }) : t("count", { count: todoList.length }), icon: "list", tone: lateTodos ? "rose" : "violet", badge: lateTodos },
                { href: `${path}?tab=call`, title: t("tabCall"), icon: "mail", tone: "teal" },
                { href: `${path}?tab=orders`, title: t("tabOrders"), sub: ev.orders_open ? t("open") : t("closed"), icon: "tag", tone: "amber" },
                { href: `${path}?tab=evaluation`, title: t("tabEvaluation"), sub: ev.prev_strengths || ev.prev_improvements ? t("prevEvaluationSub") : null, icon: "star", tone: "violet" },
                { href: `${path}?tab=copy`, title: t("tabCopy"), icon: "copy", tone: "slate" },
              ]}
            />
          )}
          {!manage && canOrders && (
            <Tiles items={[{ href: `${path}?tab=orders`, title: t("tabOrders"), icon: "tag", tone: "amber" }]} />
          )}
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("roster")}</h2>
            <p className="text-xs text-slate-500">{t("rosterHelp")}</p>
            {board.slots.length && board.tasks.length ? roster(false) : <p className="text-sm text-slate-600">{t("rosterEmpty")}</p>}
          </section>
          {ev.orders_open && (
            <Link href={`/order/${ev.order_token}`} className="btn-secondary self-start">{t("orderMeal")}</Link>
          )}
        </>
      )}

      {tab === "event" && manage && (
        <form action={saveEvent} className="card flex flex-col gap-3">
          {hiddenId}
          {back("event")}
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("eventTitle")}</span>
            <input name="title" required className="input" defaultValue={ev.title} />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("from")}</span>
              <input name="starts_on" type="date" required className="input" defaultValue={ev.starts_on} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("to")}</span>
              <input name="ends_on" type="date" className="input" defaultValue={ev.ends_on} />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("details")}</span>
            <textarea name="details" rows={4} className="input" defaultValue={ev.details ?? ""} />
          </label>
          {!ev.is_template && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="registration_open" defaultChecked={ev.registration_open} /> {t("registrationOpen")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="allow_when_full" defaultChecked={ev.allow_when_full} /> {t("allowWhenFull")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="orders_open" defaultChecked={ev.orders_open} /> {t("ordersOpen")}
              </label>
            </>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("orderInfo")}</span>
            <input name="order_info" className="input" defaultValue={ev.order_info ?? ""} placeholder={t("orderInfoPlaceholder")} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("eventManager")}</span>
            <select name="manager_id" className="input" defaultValue={ev.manager_id ?? ""}>
              <option value="">–</option>
              {((managers ?? []) as { user_id: string; name: string }[]).map((m) => (
                <option key={m.user_id} value={m.user_id}>{m.name}</option>
              ))}
            </select>
            <span className="text-xs text-slate-500">{t("eventManagerHelp")}</span>
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      )}
      {tab === "event" && manage && (
        <form action={deleteEvent} data-confirm className="self-start">
          {hiddenId}
          <input type="hidden" name="club_id" value={ev.club_id} />
          <button className="text-sm text-red-700 hover:underline">{t("deleteEvent")}</button>
        </form>
      )}

      {tab === "tasks" && manage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("tabTasks")}</h2>
          <p className="text-xs text-slate-500">{t("tasksHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {board.tasks.map((task) => (
              <li key={task.id} className="flex items-center justify-between py-2 text-sm">
                <span>{task.name}</span>
                <form action={removeRow} data-confirm>
                  <input type="hidden" name="table" value="volunteer_task" />
                  <input type="hidden" name="id" value={task.id} />
                  {back("tasks")}
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addTask} className="flex flex-wrap gap-2">
            {hiddenId}
            {back("tasks")}
            <input name="name" required className="input flex-1" placeholder={t("taskPlaceholder")} aria-label={t("taskName")} />
            <button className="btn-primary">{t("add")}</button>
          </form>
        </section>
      )}

      {tab === "slots" && manage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("tabSlots")}</h2>
          <p className="text-xs text-slate-500">{t("slotsHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {board.slots.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{day(s.day)} · {s.from}–{s.to}</span>
                <form action={removeRow} data-confirm>
                  <input type="hidden" name="table" value="volunteer_slot" />
                  <input type="hidden" name="id" value={s.id} />
                  {back("slots")}
                  <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addSlot} className="flex flex-wrap items-end gap-2">
            {hiddenId}
            {back("slots")}
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("day")}</span>
              <input name="day" type="date" required className="input" defaultValue={ev.starts_on} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("from")}</span>
              <input name="starts_at" type="time" required className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("to")}</span>
              <input name="ends_at" type="time" required className="input" />
            </label>
            <button className="btn-primary">{t("add")}</button>
          </form>
        </section>
      )}

      {tab === "roster" && manage && (
        <>
          <form action={saveNeeds} className="card flex flex-col gap-3">
            {hiddenId}
            {back("roster")}
            <h2 className="font-semibold">{t("needsTitle")}</h2>
            <p className="text-xs text-slate-500">{t("needsHelp")}</p>
            {board.slots.length && board.tasks.length ? roster(true) : <p className="text-sm text-slate-600">{t("rosterEmpty")}</p>}
            <button className="btn-primary self-start">{t("save")}</button>
          </form>
          <section className="card flex flex-col gap-3">
            <h2 className="font-semibold">{t("roster")}</h2>
            {board.slots.length && board.tasks.length ? roster(false) : null}
            <p className="text-xs text-slate-500">{t("guestMark")}</p>
            {board.needs.length > 0 && (
              <form action={assignVolunteer} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                {hiddenId}
                {back("roster")}
                <label className="flex flex-col gap-1 text-sm">
                  <span className="label">{t("assignWho")}</span>
                  <select name="who" required className="input">
                    <option value="">–</option>
                    {((people ?? []) as { user_id: string; name: string }[]).map((p) => (
                      <option key={p.user_id} value={`user:${p.user_id}`}>{p.name}</option>
                    ))}
                    {((guests ?? []) as { id: string; name: string }[]).map((g) => (
                      <option key={g.id} value={`guest:${g.id}`}>{g.name} *</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="label">{t("assignWhere")}</span>
                  <select name="cell" required className="input">
                    {board.needs.map((n) => {
                      const s = board.slots.find((x) => x.id === n.slot);
                      const task = board.tasks.find((x) => x.id === n.task);
                      return (
                        <option key={`${n.slot}:${n.task}`} value={`${n.slot}:${n.task}`}>
                          {s ? `${day(s.day)} ${s.from}` : ""} · {task?.name} ({taken(n.slot, n.task).length}/{n.needed})
                        </option>
                      );
                    })}
                  </select>
                </label>
                <button className="btn-primary">{t("assign")}</button>
              </form>
            )}
            {board.signups.some((s) => s.contact || s.phone) && (
              <details className="text-sm">
                <summary className="cursor-pointer text-brand">{t("contacts")}</summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {[...new Map(board.signups.map((s) => [s.name, s])).values()].map((s) => (
                    <li key={s.id}>{s.name}: {[s.contact, s.phone].filter(Boolean).join(" · ") || "–"}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </>
      )}

      {tab === "todos" && manage && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("tabTodos")}</h2>
          <p className="text-xs text-slate-500">{t("todosHelp")}</p>
          <ul className="flex flex-col divide-y divide-slate-100">
            {todoList.map((x) => {
              const due = addDaysIso(ev.starts_on, -x.days_before);
              const late = x.status !== "done" && due < today;
              return (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div className={x.status === "done" ? "text-slate-400 line-through" : ""}>
                    <div className="font-medium">{x.title}</div>
                    <div className={`text-xs ${late ? "text-red-700" : "text-slate-500"}`}>
                      {x.days_before > 0 ? t("weeksBefore", { weeks: Math.round(x.days_before / 7) }) : x.days_before < 0 ? t("daysAfter", { days: -x.days_before }) : t("onTheDay")}
                      {" · "}{day(due)}{x.owner ? ` · ${x.owner}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {(["open", "busy", "done"] as const).map((st) => (
                      <form key={st} action={setTodoStatus}>
                        <input type="hidden" name="id" value={x.id} />
                        <input type="hidden" name="status" value={st} />
                        {back("todos")}
                        <button className={`chip text-xs ${x.status === st ? "bg-ink text-white" : ""}`}>{t(`status_${st}`)}</button>
                      </form>
                    ))}
                    <form action={removeRow} data-confirm>
                      <input type="hidden" name="table" value="volunteer_todo" />
                      <input type="hidden" name="id" value={x.id} />
                      {back("todos")}
                      <button className="ml-1 text-xs text-red-700" aria-label={t("remove")}>×</button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
          <form action={addTodo} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            {hiddenId}
            {back("todos")}
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="label">{t("todoTitle")}</span>
              <input name="title" required className="input" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("weeksBeforeLabel")}</span>
              <input name="weeks_before" type="number" step="1" className="input w-24" defaultValue={4} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="label">{t("owner")}</span>
              <input name="owner" className="input w-40" />
            </label>
            <button className="btn-primary">{t("add")}</button>
          </form>
        </section>
      )}

      {tab === "call" && manage && (
        <form action={sendCall} className="card flex flex-col gap-3">
          {hiddenId}
          {back("call")}
          <h2 className="font-semibold">{t("tabCall")}</h2>
          {typeof sp.sent === "string" && <p className="text-sm text-emerald-800">{t("sentTo", { count: Number(sp.sent) })}</p>}
          <p className="text-xs text-slate-500">{t("callHelp")}</p>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="label">{t("callKind")}</legend>
            {(["call", "reminder", "thanks"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="radio" name="kind" value={k} defaultChecked={k === "call"} /> {t(`kind_${k}`)}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="members" defaultChecked /> {t("callMembers")}
          </label>
          {!!guests?.length && (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="label">{t("callGuests")}</legend>
              {((guests ?? []) as { id: string; name: string; email: string | null }[]).map((g) => (
                <label key={g.id} className="flex items-center gap-2">
                  <input type="checkbox" name="guest" value={g.id} disabled={!g.email} defaultChecked={!!g.email} />
                  {g.name} <span className="text-xs text-slate-500">{g.email ?? t("noEmail")}</span>
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("message")}</span>
            <textarea name="message" rows={3} className="input" />
          </label>
          <button className="btn-primary self-start">{t("send")}</button>
          <p className="text-xs text-slate-500">{t("autoReminder")}</p>
        </form>
      )}

      {tab === "orders" && (manage || canOrders) && (
        <>
          <section className="card flex flex-col gap-2">
            <h2 className="font-semibold">{t("orderLink")}</h2>
            <p className="text-xs text-slate-500">{ev.orders_open ? t("orderLinkHelp") : t("ordersClosedHelp")}</p>
            <Link href={`/order/${ev.order_token}`} className="break-all text-sm text-brand">{site}/order/{ev.order_token}</Link>
          </section>
          {manage && (
            <section className="card flex flex-col gap-3">
              <h2 className="font-semibold">{t("menu")}</h2>
              <ul className="flex flex-col divide-y divide-slate-100">
                {((menu ?? []) as { id: string; name: string; price_cents: number }[]).map((m) => (
                  <li key={m.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{m.name} · {euro(m.price_cents, locale)}</span>
                    <form action={removeRow} data-confirm>
                      <input type="hidden" name="table" value="event_menu_item" />
                      <input type="hidden" name="id" value={m.id} />
                      {back("orders")}
                      <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                    </form>
                  </li>
                ))}
              </ul>
              <form action={addMenuItem} className="flex flex-wrap gap-2">
                {hiddenId}
                {back("orders")}
                <input name="name" required className="input flex-1" placeholder={t("menuItem")} aria-label={t("menuItem")} />
                <input name="price" required inputMode="decimal" className="input w-24" placeholder="14,00" aria-label={t("price")} />
                <button className="btn-primary">{t("add")}</button>
              </form>
              <h3 className="text-sm font-semibold">{t("orderShifts")}</h3>
              <p className="text-xs text-slate-500">{t("orderShiftsHelp")}</p>
              <ul className="flex flex-col divide-y divide-slate-100">
                {((shifts ?? []) as { id: string; label: string }[]).map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{s.label}</span>
                    <form action={removeRow} data-confirm>
                      <input type="hidden" name="table" value="event_order_shift" />
                      <input type="hidden" name="id" value={s.id} />
                      {back("orders")}
                      <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                    </form>
                  </li>
                ))}
              </ul>
              <form action={addOrderShift} className="flex flex-wrap gap-2">
                {hiddenId}
                {back("orders")}
                <input name="label" required className="input flex-1" placeholder={t("orderShiftPlaceholder")} aria-label={t("orderShifts")} />
                <button className="btn-primary">{t("add")}</button>
              </form>
            </section>
          )}
          {orders && (
            <>
              <section className="card flex flex-col gap-2">
                <h2 className="font-semibold">{t("totals")}</h2>
                {orders.totals.length ? (
                  <table className="text-sm">
                    <tbody>
                      {orders.totals.map((x) => (
                        <tr key={`${x.shift}-${x.item}`} className="border-t border-slate-100">
                          <td className="py-1 pr-3">{x.shift}</td>
                          <td className="py-1 pr-3">{x.item}</td>
                          <td className="py-1 text-right font-semibold">{x.quantity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-slate-600">{t("noOrders")}</p>
                )}
                <p className="text-xs text-slate-500">
                  {t("ordersSummary", {
                    count: orders.orders.filter((o) => !o.cancelled).length,
                    total: euro(orders.orders.filter((o) => !o.cancelled).reduce((s, o) => s + o.total_cents, 0), locale),
                    open: euro(orders.orders.filter((o) => !o.cancelled && !o.paid).reduce((s, o) => s + o.total_cents - o.paid_cents, 0), locale),
                  })}
                </p>
              </section>
              <section className="card flex flex-col gap-2">
                <h2 className="font-semibold">{t("ordersList")}</h2>
                <ul className="flex flex-col divide-y divide-slate-100">
                  {orders.orders.map((o) => (
                    <li key={o.id} className={`flex flex-wrap items-start justify-between gap-2 py-2 text-sm ${o.cancelled ? "text-slate-400 line-through" : ""}`}>
                      <div>
                        <div className="font-medium">{o.name}{o.shift ? ` · ${o.shift}` : ""}</div>
                        <div className="text-xs text-slate-500">
                          {(o.lines ?? []).map((l) => `${l.quantity} × ${l.item}`).join(", ")}
                          {o.note ? ` · ${o.note}` : ""}
                        </div>
                        <div className="text-xs text-slate-500">{euro(o.total_cents, locale)} · {o.reference}{o.email ? ` · ${o.email}` : ""}{o.phone ? ` · ${o.phone}` : ""}</div>
                      </div>
                      {!o.cancelled && (
                        <div className="flex items-center gap-2">
                          <form action={setOrderPaid}>
                            <input type="hidden" name="id" value={o.id} />
                            <input type="hidden" name="paid" value={o.paid ? "0" : "1"} />
                            {back("orders")}
                            <button className={`chip text-xs ${o.paid ? "bg-emerald-600 text-white" : ""}`}>{o.paid ? t("paid") : t("markPaid")}</button>
                          </form>
                          <PartPayment kind="meal" id={o.id} total={o.total_cents} paid={o.paid_cents} back={`/volunteer/${id}?tab=orders`} />
                          <form action={cancelOrder}>
                            <input type="hidden" name="id" value={o.id} />
                            {back("orders")}
                            <button className="text-xs text-red-700 hover:underline">{t("cancelOrder")}</button>
                          </form>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </>
      )}

      {tab === "evaluation" && manage && (ev.prev_strengths || ev.prev_improvements) && (
        <section className="card flex flex-col gap-3 text-sm">
          <h2 className="text-base font-semibold">{t("prevEvaluation")}</h2>
          {ev.prev_strengths && (
            <div>
              <div className="label">{t("strengths")}</div>
              <p className="whitespace-pre-line">{ev.prev_strengths}</p>
            </div>
          )}
          {ev.prev_improvements && (
            <div>
              <div className="label">{t("improvements")}</div>
              <p className="whitespace-pre-line">{ev.prev_improvements}</p>
            </div>
          )}
        </section>
      )}
      {tab === "evaluation" && manage && (
        <form action={saveEvaluation} className="card flex flex-col gap-3">
          {hiddenId}
          {back("evaluation")}
          <h2 className="font-semibold">{t("tabEvaluation")}</h2>
          <p className="text-xs text-slate-500">{t("evaluationHelp")}</p>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("strengths")}</span>
            <textarea name="eval_strengths" rows={4} className="input" defaultValue={ev.eval_strengths ?? ""} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("improvements")}</span>
            <textarea name="eval_improvements" rows={4} className="input" defaultValue={ev.eval_improvements ?? ""} />
          </label>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      )}

      {tab === "copy" && manage && (
        <form action={copyEvent} className="card flex flex-col gap-3">
          {hiddenId}
          {back("copy")}
          <h2 className="font-semibold">{t("tabCopy")}</h2>
          <p className="text-xs text-slate-500">{t("copyHelp")}</p>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("eventTitle")}</span>
            <input name="title" className="input" defaultValue={ev.title.replace(/\s*\((sjabloon|modèle|template)\)$/i, "")} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{t("newStart")}</span>
            <input name="starts_on" type="date" required className="input" defaultValue={addDaysIso(ev.starts_on, 364)} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="as_template" /> {t("saveAsTemplate")}
          </label>
          <button className="btn-primary self-start">{t("copy")}</button>
        </form>
      )}
    </div>
  );
}
