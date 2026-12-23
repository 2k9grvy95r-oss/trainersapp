import { PartPayment } from "@/components/part-payment";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { RouteLink } from "@/components/route-link";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { CampFields } from "@/components/camp-fields";
import { dayDate } from "@/lib/volunteer";
import { siteUrl } from "@/lib/site";
import { setCampGuest } from "../../club/open-actions";
import { deleteCamp, inviteToCamp, saveCamp, setCampParticipant } from "../../club/work-actions";

type Participant = {
  player_id: string; name: string; club: string | null; ranking: string | null; status: string; note: string | null;
  reference: string; paid_at: string | null; updated_at: string; paid_cents: number;
};

type Guest = {
  id: string; first_name: string; last_name: string; birth_year: number | null; email: string; phone: string | null; club: string | null; note: string | null;
  status: string; reference: string; paid_at: string | null; paid_cents: number;
};

// One camp for its organiser: invite groups or players, follow registrations, waiting list and payments.
export default async function CampPage({ params, searchParams }: PageProps<"/camps/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : "";
  const path = `/camps/${id}`;
  const t = await getTranslations("work");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const to = await getTranslations("open");
  const [{ data: camp }, { data: manager }, { data: people }, { data: guestData }] = await Promise.all([
    supabase.from("camp").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("camp_manager", { p_camp: id }),
    supabase.rpc("camp_participants", { p_camp: id }),
    supabase.from("camp_guest").select("id, first_name, last_name, birth_year, email, phone, club, note, status, reference, paid_at, paid_cents").eq("camp_id", id).order("created_at"),
  ]);
  if (!camp || !manager) notFound();
  const column = camp.org_kind === "club" ? "club_id" : camp.org_kind === "province" ? "province_id" : "wing_id";
  const [{ data: groups }, { data: found }] = await Promise.all([
    supabase.from("training_group").select("id, name, season!inner(is_current)").eq(column, camp.org_id).eq("season.is_current", true).order("name"),
    q ? supabase.rpc("camp_player_search", { p_camp: id, p_query: q }) : Promise.resolve({ data: [] }),
  ]);
  const list = (people ?? []) as Participant[];
  const order = ["registered", "waitlist", "cancelled"];
  const guests = ((guestData ?? []) as Guest[]).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const everyone = [...list, ...guests];
  const reg = everyone.filter((p) => p.status === "registered");
  const paidCount = reg.filter((p) => p.paid_at).length;
  const publicLink = `${await siteUrl()}/camp/${camp.public_token}`;
  const day = (d: string) => format.dateTime(dayDate(d), { day: "numeric", month: "short", year: "numeric" });
  const back = <input type="hidden" name="back" value={path} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{camp.title}</h1>
        <p className="page-sub">
          {day(camp.starts_on)}
          {camp.ends_on !== camp.starts_on && ` – ${day(camp.ends_on)}`}
          {camp.location && ` · ${camp.location}`} <RouteLink to={camp.location} />
        </p>
      </div>
      <TabBack href="/camps" label={t("camps")} tab={null} />
      <Flash msg={sp.msg} />

      <section className="card grid grid-cols-2 gap-2 text-center text-sm sm:grid-cols-4">
        <div><div className="text-xl font-bold">{reg.length}{camp.max_participants ? `/${camp.max_participants}` : ""}</div><div className="text-xs text-slate-500">{t("status.registered")}</div></div>
        <div><div className="text-xl font-bold">{everyone.filter((p) => p.status === "waitlist").length}</div><div className="text-xs text-slate-500">{t("status.waitlist")}</div></div>
        <div><div className="text-xl font-bold">{list.filter((p) => p.status === "invited").length}</div><div className="text-xs text-slate-500">{t("status.invited")}</div></div>
        <div><div className="text-xl font-bold">{camp.price_cents ? `${paidCount}/${reg.length}` : "–"}</div><div className="text-xs text-slate-500">{t("paidCount")}</div></div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("participants")}</h2>
        {!list.length && <p className="card text-sm text-slate-600">{t("noParticipants")}</p>}
        {list.map((p) => (
          <div key={p.player_id} className="card flex flex-col gap-1 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">
                {p.name} {p.ranking && <span className="text-xs text-slate-500">{p.ranking}</span>}
              </span>
              <span className="text-xs text-slate-500">{p.club}</span>
            </div>
            {p.note && <p className="text-xs text-slate-600">“{p.note}”</p>}
            <form action={setCampParticipant} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="camp_id" value={id} />
              <input type="hidden" name="player_id" value={p.player_id} />
              {back}
              <select name="action" defaultValue={p.status} className="input w-auto py-1 text-xs">
                {["invited", "registered", "waitlist", "declined", "cancelled"].map((s) => (
                  <option key={s} value={s}>{t(`status.${s}`)}</option>
                ))}
              </select>
              <button className="btn-secondary py-1 text-xs">{t("save")}</button>
              <span className="text-xs text-slate-400">{p.reference}</span>
            </form>
            {camp.price_cents > 0 && p.status === "registered" && (
              <form action={setCampParticipant}>
                <input type="hidden" name="camp_id" value={id} />
                <input type="hidden" name="player_id" value={p.player_id} />
                <input type="hidden" name="action" value={p.paid_at ? "unpaid" : "paid"} />
                {back}
                <button className={`chip ${p.paid_at ? "bg-emerald-100 text-emerald-800" : ""}`}>
                  {p.paid_at ? t("paidOn", { date: day(p.paid_at) }) : t("markPaid")}
                </button>
              </form>
            )}
            {p.status === "registered" && <PartPayment kind="camp" id={id} player={p.player_id} total={camp.price_cents} paid={p.paid_cents} back={`/camps/${id}`} />}
          </div>
        ))}
      </section>

      {(camp.open_to_public || guests.length > 0) && (
        <section className="flex flex-col gap-2">
          <h2 className="section-title">{to("guests")}</h2>
          {camp.open_to_public && (
            <p className="card break-all text-sm">{to("publicLink")} <a href={publicLink} target="_blank" className="font-mono text-brand">{publicLink}</a></p>
          )}
          {!guests.length && <p className="card text-sm text-slate-600">{to("noGuests")}</p>}
          {guests.map((g) => (
            <div key={g.id} className={`card flex flex-col gap-1 text-sm ${g.status === "cancelled" ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{g.first_name} {g.last_name}{g.birth_year && <span className="text-xs text-slate-500"> ({g.birth_year})</span>}</span>
                <span className="text-xs text-slate-500">{g.club}</span>
              </div>
              <div className="text-xs text-slate-600"><a href={`mailto:${g.email}`} className="text-brand">{g.email}</a>{g.phone && ` · ${g.phone}`}</div>
              {g.note && <p className="text-xs text-slate-600">“{g.note}”</p>}
              <form action={setCampGuest} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={g.id} />
                {back}
                <select name="action" defaultValue={g.status} className="input w-auto py-1 text-xs" aria-label={to("statusOf", { name: `${g.first_name} ${g.last_name}` })}>
                  {order.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                </select>
                <button className="btn-secondary py-1 text-xs">{t("save")}</button>
                {camp.price_cents > 0 && g.status === "registered" && (
                  <button name="action" value={g.paid_at ? "unpaid" : "paid"} className={`chip ${g.paid_at ? "bg-emerald-100 text-emerald-800" : ""}`}>
                    {g.paid_at ? t("paidOn", { date: day(g.paid_at) }) : t("markPaid")}
                  </button>
                )}
                <span className="text-xs text-slate-400">{g.reference}</span>
              </form>
              {g.status === "registered" && <PartPayment kind="guest" id={g.id} total={camp.price_cents} paid={g.paid_cents} back={path} />}
              <form action={setCampGuest} data-confirm>
                <input type="hidden" name="id" value={g.id} />
                <input type="hidden" name="action" value="remove" />
                {back}
                <button className="text-xs text-red-700 hover:underline">{to("removeGuest")}</button>
              </form>
            </div>
          ))}
        </section>
      )}

      <section className="card flex flex-col gap-3 text-sm">
        <h2 className="font-semibold">{t("invite")}</h2>
        <p className="text-xs text-slate-500">{t("inviteHelp")}</p>
        <form action={inviteToCamp} className="flex flex-col gap-2">
          <input type="hidden" name="camp_id" value={id} />
          {back}
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {(groups ?? []).map((g) => (
              <label key={g.id} className="flex items-center gap-2">
                <input type="checkbox" name="group" value={g.id} /> {g.name}
              </label>
            ))}
            {!(groups ?? []).length && <span className="text-xs text-slate-500">{t("noGroups")}</span>}
          </div>
          {((found ?? []) as { player_id: string; name: string; club: string; ranking: string | null }[]).map((p) => (
            <label key={p.player_id} className="flex items-center gap-2">
              <input type="checkbox" name="player" value={p.player_id} defaultChecked /> {p.name}
              <span className="text-xs text-slate-500">{p.club} {p.ranking}</span>
            </label>
          ))}
          <button className="btn-primary self-start">{t("sendInvites")}</button>
        </form>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} minLength={2} className="input flex-1" placeholder={t("searchPlayer")} />
          <button className="btn-secondary">{t("search")}</button>
        </form>
      </section>

      <details className="card text-sm">
        <summary className="cursor-pointer font-semibold">{t("editCamp")}</summary>
        <form action={saveCamp} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="id" value={id} />
          {back}
          <CampFields t={t} c={camp} club={camp.org_kind === "club"} />
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
        <form action={deleteCamp} data-confirm className="mt-3">
          <input type="hidden" name="id" value={id} />
          {back}
          <button className="text-xs text-red-700 hover:underline">{t("deleteCamp")}</button>
        </form>
      </details>
    </div>
  );
}
