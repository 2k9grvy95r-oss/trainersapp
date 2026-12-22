import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext } from "@/lib/context";
import { Flash } from "@/components/flash";
import { RouteLink } from "@/components/route-link";
import { TabBack } from "@/components/tiles";
import { addRide, removeRide, replyRide } from "../../../together-actions";

type Ride = { id: string; kind: "offer" | "ask"; name: string; seats: number; note: string | null; mine: boolean; joined: boolean; replies: string[] };
type Board = { title: string; date: string; time: string | null; location: string | null; rides: Ride[] };

// Lifts to a training or a match: who has free seats, who looks for one.
export default async function RidesPage({ params, searchParams }: PageProps<"/rides/[kind]/[id]">) {
  const { kind, id } = await params;
  if ((kind !== "training" && kind !== "event") || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { msg } = await searchParams;
  const t = await getTranslations("together");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();
  const [{ data }, { current }] = await Promise.all([
    supabase.rpc("ride_board", { p_training: kind === "training" ? id : null, p_event: kind === "event" ? id : null }),
    getCurrentContext(supabase, user.id),
  ]);
  const board = data as Board | null;
  if (!board) notFound();
  const path = `/rides/${kind}/${id}`;
  const common = (
    <>
      <input type="hidden" name="back" value={path} />
      <input type="hidden" name="player_id" value={current?.player_id ?? ""} />
    </>
  );
  const target = <input type="hidden" name={kind === "training" ? "training_id" : "event_id"} value={id} />;
  const list = (k: Ride["kind"]) => board.rides.filter((r) => r.kind === k);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("rides")}</h1>
        <p className="page-sub">
          {board.title} · {format.dateTime(new Date(`${board.date}T12:00:00Z`), { weekday: "long", day: "numeric", month: "long" })}
          {board.time ? ` · ${board.time}` : ""} <RouteLink to={board.location} />
        </p>
      </div>
      <TabBack href={kind === "event" ? `/matches/${id}` : current?.player_id ? "/agenda" : `/trainings/${id}`} label={t("back")} tab={null} />
      <Flash msg={msg} />
      <p className="text-xs text-slate-500">{t("ridesHelp")}</p>
      {(["offer", "ask"] as const).map((k) => (
        <section key={k} className="card flex flex-col gap-3 text-sm">
          <h2 className="font-semibold">{t(k === "offer" ? "offers" : "asks")}</h2>
          {!list(k).length && <p className="text-slate-600">{t(k === "offer" ? "noOffers" : "noAsks")}</p>}
          {list(k).map((r) => {
            const free = r.seats - r.replies.length;
            return (
              <div key={r.id} className="flex flex-col gap-1 border-t border-slate-100 pt-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{r.name}</span>
                  <span className={`text-xs font-semibold ${free > 0 ? "text-emerald-700" : "text-slate-500"}`}>
                    {k === "offer" ? t("free", { n: Math.max(0, free) }) : free > 0 ? t("looking") : t("found")}
                  </span>
                </div>
                {r.note && <p className="text-slate-600">{r.note}</p>}
                {r.replies.length > 0 && <p className="text-xs text-slate-600">{t(k === "offer" ? "along" : "takenBy", { names: r.replies.join(", ") })}</p>}
                {r.mine ? (
                  <form action={removeRide} data-confirm>
                    <input type="hidden" name="ride_id" value={r.id} />
                    {common}
                    <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                ) : (
                  (r.joined || free > 0) && (
                    <form action={replyRide}>
                      <input type="hidden" name="ride_id" value={r.id} />
                      {common}
                      <button name="join" value={r.joined ? "0" : "1"} className="btn-secondary">
                        {t(r.joined ? "leave" : k === "offer" ? "join" : "take")}
                      </button>
                    </form>
                  )
                )}
              </div>
            );
          })}
          <details open={!board.rides.length && k === "offer"}>
            <summary className="cursor-pointer text-brand">{t(k === "offer" ? "newOffer" : "newAsk")}</summary>
            <form action={addRide} className="mt-2 flex flex-wrap items-end gap-2">
              {common}
              {target}
              <input type="hidden" name="kind" value={k} />
              {k === "offer" && (
                <label className="flex flex-col gap-1">
                  <span className="label">{t("seats")}</span>
                  <input name="seats" type="number" min={1} max={8} defaultValue={3} required className="input w-20" />
                </label>
              )}
              <input name="note" maxLength={300} className="input min-w-40 flex-1" placeholder={t("rideNote")} aria-label={t("rideNote")} />
              <button className="btn-primary">{t("place")}</button>
            </form>
          </details>
        </section>
      ))}
    </div>
  );
}
