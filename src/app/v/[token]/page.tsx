import { getFormatter, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { LocalePicker } from "@/components/locale-picker";
import { dayDate, todayBrussels } from "@/lib/volunteer";
import { guestCancel, guestSignUp } from "./actions";

type GuestEvent = {
  id: string; title: string; details: string | null; starts_on: string; ends_on: string; allow_when_full: boolean;
  tasks: { id: string; name: string }[];
  slots: { id: string; day: string; from: string; to: string }[];
  needs: { slot: string; task: string; needed: number; taken: number }[];
  mine: { id: string; slot: string; task: string }[];
};
type View = { name: string; club: string; events: GuestEvent[] };

// Page a volunteer without an account opens from the club's mail: sign up for a shift or cancel it.
export default async function GuestVolunteerPage({ params, searchParams }: PageProps<"/v/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const t = await getTranslations("volunteer");
  const format = await getFormatter();
  const supabase = await createClient();
  const { data } = /^[0-9a-f-]{36}$/.test(token) ? await supabase.rpc("guest_volunteer_view", { p_token: token }) : { data: null };
  const view = data as View | null;
  const today = todayBrussels();
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      <h1 className="page-title">{view ? t("guestTitle", { club: view.club }) : t("title")}</h1>
      <Flash msg={sp.msg} />
      {!view ? (
        <p className="card text-slate-700">{t("guestInvalid")}</p>
      ) : (
        <>
          <p className="text-sm text-slate-700">{t("guestIntro", { name: view.name })}</p>
          {view.events.length === 0 && <p className="card text-sm text-slate-600">{t("noOpenEvents")}</p>}
          {view.events.map((e) => (
            <section key={e.id} className="card flex flex-col gap-3">
              <div>
                <h2 className="font-semibold">{e.title}</h2>
                <p className="text-xs text-slate-500">{e.starts_on === e.ends_on ? day(e.starts_on) : `${day(e.starts_on)} – ${day(e.ends_on)}`}</p>
                {e.details && <p className="mt-1 whitespace-pre-line text-sm">{e.details}</p>}
              </div>
              {e.mine.length > 0 && (
                <div className="rounded-lg bg-emerald-50 p-2 text-sm">
                  <div className="font-medium">{t("yourShifts")}</div>
                  <ul>
                    {e.mine.map((m) => {
                      const s = e.slots.find((x) => x.id === m.slot);
                      const task = e.tasks.find((x) => x.id === m.task);
                      return (
                        <li key={m.id} className="flex items-center justify-between gap-2">
                          <span>{s ? `${day(s.day)} ${s.from}–${s.to}` : ""} · {task?.name}</span>
                          {s && s.day >= today && (
                            <form action={guestCancel}>
                              <input type="hidden" name="token" value={token} />
                              <input type="hidden" name="signup_id" value={m.id} />
                              <button className="text-xs text-red-700 hover:underline">{t("cancel")}</button>
                            </form>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <ul className="flex flex-col divide-y divide-slate-100">
                {e.slots.filter((s) => s.day >= today).map((s) => {
                  const open = e.needs.filter((n) => n.slot === s.id);
                  if (!open.length) return null;
                  return (
                    <li key={s.id} className="py-2 text-sm">
                      <div className="font-medium">{day(s.day)} · {s.from}–{s.to}</div>
                      <ul className="mt-1 flex flex-col gap-1">
                        {open.map((n) => {
                          const task = e.tasks.find((x) => x.id === n.task);
                          const mine = e.mine.some((m) => m.slot === n.slot && m.task === n.task);
                          const full = n.taken >= n.needed;
                          return (
                            <li key={n.task} className="flex items-center justify-between gap-2">
                              <span>{task?.name} <span className="text-xs text-slate-500">({n.taken}/{n.needed})</span></span>
                              {mine ? (
                                <span className="text-xs text-emerald-700">✓</span>
                              ) : !full || e.allow_when_full ? (
                                <form action={guestSignUp}>
                                  <input type="hidden" name="token" value={token} />
                                  <input type="hidden" name="slot_id" value={n.slot} />
                                  <input type="hidden" name="task_id" value={n.task} />
                                  <button className="rounded bg-ink px-2 py-0.5 text-xs font-semibold text-white">{t("iHelp")}</button>
                                </form>
                              ) : (
                                <span className="text-xs text-slate-500">{t("full")}</span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <p className="text-xs text-slate-500">{t("guestPrivacy")}</p>
        </>
      )}
      <LocalePicker />
    </main>
  );
}
