import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { dayDate } from "@/lib/volunteer";
import { rankingStrength } from "@/lib/club";
import { addLadderPlayers, deleteLadder, ladderAction, saveLadder } from "../../open-actions";

type Player = { id: string; name: string; ranking: string | null; place: number; mine: boolean; busy: boolean };
type Match = {
  id: string; challenger: string; opponent: string; status: "open" | "played"; play_by: string; played_on: string | null;
  sets_challenger: number | null; sets_opponent: number | null; mine: boolean;
};
type Ladder = { id: string; name: string; reach: number; days: number; active: boolean; players: Player[]; matches: Match[] };

// The club ladder: members challenge somebody a few places higher; who wins takes the place.
export default async function LadderPage({ params, searchParams }: PageProps<"/club/[club]/ladder">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/ladder`;
  const t = await getTranslations("open");
  const tc = await getTranslations("clubHub");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: member }, { data: admin }, { data: ladderData }, { data: mineIds }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("in_club", { p_club: club }),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.rpc("club_ladders", { p_club: club }),
    supabase.rpc("my_voice_players"),
  ]);
  if (!clubRow || (!member && !admin)) notFound();
  // Me and my children, as far as they play for this club.
  const { data: mineData } = (mineIds as string[] | null)?.length
    ? await supabase.from("player").select("id, first_name, last_name").eq("club_id", club).eq("active", true).in("id", mineIds as string[])
    : { data: [] };
  const family = (mineData ?? []) as { id: string; first_name: string; last_name: string }[];
  const { data: clubData } = admin
    ? await supabase.from("player").select("id, first_name, last_name, ranking").eq("club_id", club).eq("active", true).is("deleted_at", null)
    : { data: [] };
  const clubPlayers = ((clubData ?? []) as { id: string; first_name: string; last_name: string; ranking: string | null }[])
    .sort((a, b) => rankingStrength(a.ranking) - rankingStrength(b.ranking) || a.last_name.localeCompare(b.last_name));
  const ladders = ((ladderData ?? []) as Ladder[]).filter((l) => l.active || admin);
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const hidden = (values: Record<string, string>) => (
    <>
      <input type="hidden" name="back" value={path} />
      {Object.entries(values).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    </>
  );
  const settings = (l?: Ladder) => (
    <form action={saveLadder} className="mt-2 flex flex-col gap-2">
      <input type="hidden" name="club_id" value={club} />
      {l && <input type="hidden" name="id" value={l.id} />}
      <label className="flex flex-col gap-1"><span className="label">{t("ladderName")}</span><input name="name" required maxLength={80} className="input" defaultValue={l?.name ?? t("ladder")} /></label>
      <label className="flex items-center justify-between gap-2"><span>{t("ladderReach")}</span><input name="reach" type="number" min={1} max={20} required className="input w-20" defaultValue={l?.reach ?? 3} /></label>
      <label className="flex items-center justify-between gap-2"><span>{t("ladderDays")}</span><input name="days" type="number" min={3} max={90} required className="input w-20" defaultValue={l?.days ?? 14} /></label>
      {l && <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={l.active} />{t("ladderActive")}</label>}
      <button className="btn-primary self-start">{l ? t("save") : t("ladderCreate")}</button>
    </form>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("ladder")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={tc("title")} tab={null} />
      <Flash msg={sp.msg} />
      {!ladders.length && <p className="card text-sm text-slate-600">{t("noLadder")}</p>}
      {ladders.map((l) => {
        const mine = l.players.filter((p) => p.mine);
        const open = l.matches.filter((m) => m.status === "open");
        const played = l.matches.filter((m) => m.status === "played");
        const joinable = family.filter((f) => !l.players.some((p) => p.id === f.id));
        return (
          <section key={l.id} className="card flex flex-col gap-3 text-sm" aria-label={l.name}>
            <div>
              <h2 className="text-base font-bold">{l.name}{!l.active && <span className="ml-2 text-xs font-normal text-slate-500">{t("ladderStopped")}</span>}</h2>
              <p className="text-xs text-slate-500">{t("ladderRules", { reach: l.reach, days: l.days })}</p>
            </div>
            {open.length > 0 && (
              <ul className="flex flex-col gap-2">
                {open.map((m) => (
                  <li key={m.id} className="flex flex-col gap-2 rounded-lg bg-amber-50 p-2">
                    <span><strong>{m.challenger}</strong> {t("challenges")} <strong>{m.opponent}</strong> <span className="text-xs text-slate-600">{t("playBy", { date: day(m.play_by) })}</span></span>
                    {(m.mine || admin) && (
                      <form action={ladderAction} className="flex flex-wrap items-center gap-2">
                        {hidden({ match_id: m.id })}
                        <input name="sets_challenger" type="number" min={0} max={4} className="input w-16 py-1 text-center" aria-label={t("setsOf", { name: m.challenger })} />
                        <span>–</span>
                        <input name="sets_opponent" type="number" min={0} max={4} className="input w-16 py-1 text-center" aria-label={t("setsOf", { name: m.opponent })} />
                        <button name="op" value="result" className="btn-primary py-1">{t("saveResult")}</button>
                        <button name="op" value="cancel" className="text-xs text-red-700 underline">{t("cancelChallenge")}</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <ol className="flex flex-col divide-y divide-slate-100">
              {l.players.map((p) => {
                const by = l.active && !p.busy ? mine.filter((x) => !x.busy && x.place > p.place && x.place - p.place <= l.reach) : [];
                return (
                  <li key={p.id} className={`flex flex-wrap items-center gap-2 py-2 ${p.mine ? "font-semibold" : ""}`}>
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${p.place <= 3 ? "bg-amber-200 text-amber-900" : "bg-slate-100"}`}>{p.place}</span>
                    <span className="flex-1">{p.name} {p.ranking && <span className="text-xs font-normal text-slate-500">{p.ranking}</span>}{p.busy && <span className="block text-xs font-normal text-amber-800">{t("busy")}</span>}</span>
                    {by.map((x) => (
                      <form key={x.id} action={ladderAction}>
                        {hidden({ op: "challenge", ladder_id: l.id, player_id: x.id, opponent_id: p.id })}
                        <button className="btn-secondary py-1">{mine.length > 1 ? t("challengeAs", { name: x.name }) : t("challenge")}</button>
                      </form>
                    ))}
                    {p.mine && (
                      <form action={ladderAction} data-confirm>
                        {hidden({ op: "leave", ladder_id: l.id, player_id: p.id })}
                        <button className="text-xs font-normal text-slate-500 underline" aria-label={t("leaveNamed", { name: p.name })}>{t("leave")}</button>
                      </form>
                    )}
                    {admin && (
                      <form action={ladderAction} className="flex gap-1">
                        {hidden({ ladder_id: l.id, player_id: p.id })}
                        <button name="op" value="up" disabled={p.place === 1} className="chip disabled:opacity-30" aria-label={t("upNamed", { name: p.name })}>↑</button>
                        <button name="op" value="down" disabled={p.place === l.players.length} className="chip disabled:opacity-30" aria-label={t("downNamed", { name: p.name })}>↓</button>
                        {!p.mine && <button data-confirm name="op" value="leave" className="chip text-red-700" aria-label={t("removeNamed", { name: p.name })}>×</button>}
                      </form>
                    )}
                  </li>
                );
              })}
            </ol>
            {!l.players.length && <p className="text-slate-600">{t("ladderEmpty")}</p>}
            {l.active && joinable.map((f) => (
              <form key={f.id} action={ladderAction} className="flex flex-wrap items-center gap-2">
                {hidden({ op: "join", ladder_id: l.id, player_id: f.id })}
                <button className="btn-primary">{t("joinAs", { name: `${f.first_name} ${f.last_name}` })}</button>
                <span className="text-xs text-slate-500">{t("joinHelp")}</span>
              </form>
            ))}
            {played.length > 0 && (
              <details>
                <summary className="cursor-pointer font-semibold">{t("lastResults")}</summary>
                <ul className="mt-1 flex flex-col divide-y divide-slate-100">
                  {played.map((m) => (
                    <li key={m.id} className="flex items-baseline justify-between gap-2 py-1">
                      <span>{m.challenger} – {m.opponent}</span>
                      <span className="shrink-0 tabular-nums"><strong>{m.sets_challenger}–{m.sets_opponent}</strong> <span className="text-xs text-slate-500">{m.played_on && day(m.played_on)}</span></span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {admin && clubPlayers.some((c) => !l.players.some((p) => p.id === c.id)) && (
              <details className="border-t border-slate-100 pt-2" open={!l.players.length}>
                <summary className="cursor-pointer text-xs text-brand">{t("ladderAdd")}</summary>
                <form action={addLadderPlayers} className="mt-2 flex flex-col gap-2">
                  {hidden({ ladder_id: l.id })}
                  <div className="grid max-h-60 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                    {clubPlayers.filter((c) => !l.players.some((p) => p.id === c.id)).map((c) => (
                      <label key={c.id} className="flex items-center gap-2">
                        <input type="checkbox" name="player" value={c.id} />{c.first_name} {c.last_name} <span className="text-xs text-slate-500">{c.ranking}</span>
                      </label>
                    ))}
                  </div>
                  <button className="btn-secondary self-start">{t("ladderAddButton")}</button>
                </form>
              </details>
            )}
            {admin && (
              <details className="border-t border-slate-100 pt-2">
                <summary className="cursor-pointer text-xs text-brand">{t("ladderSettings")}</summary>
                {settings(l)}
                <div className="mt-3 flex flex-wrap gap-3">
                  <form action={ladderAction}>
                    {hidden({ op: "ranking", ladder_id: l.id })}
                    <button className="btn-secondary">{t("byRanking")}</button>
                  </form>
                  <form action={deleteLadder} data-confirm>
                    {hidden({ id: l.id })}
                    <button className="text-xs text-red-700 hover:underline">{t("ladderDelete")}</button>
                  </form>
                </div>
              </details>
            )}
          </section>
        );
      })}
      {admin && (
        <details className="card text-sm" open={!ladders.length}>
          <summary className="cursor-pointer font-semibold">{t("ladderNew")}</summary>
          {settings()}
        </details>
      )}
      <p className="text-xs text-slate-500">{t("ladderNote")}</p>
    </div>
  );
}
