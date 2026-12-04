import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

type Own = { id: string; name: string; ranking: string | null; appearances: number; availability: string | null; note: string | null };
type Their = { member: string; name: string | null; ranking: string | null; appearances: number; recent: number; likely: boolean };
type Pair = { player_id: string; member: string; played: number; won: number };
type Prep = { own_team: string | null; opponent_team: string | null; ours: Own[]; theirs: Their[]; pairs: Pair[] };

const DOT: Record<string, string> = { yes: "bg-emerald-500", maybe: "bg-amber-500", no: "bg-red-500" };

// Interclub preparation: per player of the opposing team, how each of our players did against them.
export default async function PreparePage({ params }: PageProps<"/matches/[id]/prepare">) {
  const { id } = await params;
  const t = await getTranslations("prepare");
  const ta = await getTranslations("availability");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: event } = await supabase.from("event").select("id, name, date, start_time, kind").eq("id", id).maybeSingle();
  if (!event || event.kind !== "interclub") notFound();
  const { data, error } = await supabase.rpc("interclub_preparation", { p_event: id });
  if (error || !data) notFound();
  const p = data as Prep;
  const pair = new Map(p.pairs.map((x) => [`${x.player_id}|${x.member}`, x]));
  // Our available players first (yes, maybe, no answer), those who cannot play last.
  const order = (o: Own) => (o.availability === "yes" ? 0 : o.availability === "maybe" ? 1 : o.availability === "no" ? 3 : 2);
  const ours = [...p.ours].sort((a, b) => order(a) - order(b));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/matches/${id}`} className="text-sm text-brand hover:underline">
          ← {event.name}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">
          {format.dateTime(new Date(event.date), { dateStyle: "full" })}
          {event.start_time ? ` · ${String(event.start_time).slice(0, 5)}` : ""}
        </p>
      </div>

      <section className="card flex flex-col gap-2">
        <h2 className="font-semibold">{t("ourTeam", { team: p.own_team ?? "" })}</h2>
        {!ours.length && <p className="text-sm text-slate-600">{t("noOwn")}</p>}
        <ul className="flex flex-wrap gap-2 text-sm">
          {ours.map((o) => (
            <li key={o.id} className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
              <span className={`h-2.5 w-2.5 rounded-full ${o.availability ? DOT[o.availability] : "bg-slate-300"}`} aria-label={o.availability ? ta(o.availability) : ta("noAnswer")} />
              <Link href={`/players/${o.id}`} className="hover:underline">
                {o.name}
              </Link>
              {o.ranking && <span className="font-mono text-xs text-slate-500">{o.ranking}</span>}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">{t("legend")}</p>
      </section>

      <h2 className="section-title">{t("opponents", { team: p.opponent_team ?? "" })}</h2>
      <p className="-mt-2 text-sm text-slate-600">{t("likelyHelp")}</p>
      {!p.theirs.length && <p className="card text-sm text-slate-600">{t("noOpponents")}</p>}
      <ul className="flex flex-col gap-3">
        {p.theirs.map((o) => {
          const rows = ours.map((x) => ({ x, r: pair.get(`${x.id}|${o.member}`) })).filter((y) => y.r);
          return (
            <li key={o.member} className="card flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">
                  {o.name ?? "?"} {o.ranking && <span className="font-mono text-sm text-slate-500">{o.ranking}</span>}
                  {o.likely && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 align-middle text-[11px] font-semibold text-white">{t("likely")}</span>}
                </span>
                <span className="text-right text-xs text-slate-500">
                  {t("appearances", { n: o.appearances })}
                  <span className="block">{t("recent", { n: o.recent })}</span>
                </span>
              </div>
              {!rows.length && <p className="text-sm text-slate-500">{t("neverPlayed")}</p>}
              <ul className="flex flex-col gap-1 text-sm">
                {rows.map(({ x, r }) => (
                  <li key={x.id}>
                    <Link href={`/players/${x.id}/h2h/${encodeURIComponent(o.member)}`} className="flex items-center justify-between gap-2 hover:underline">
                      <span>{x.name}</span>
                      <span className="tabular-nums">
                        <span className="font-bold text-emerald-700">{r!.won}</span>
                        <span className="text-slate-400"> – </span>
                        <span className="font-bold text-red-700">{r!.played - r!.won}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500">{t("source")}</p>
    </div>
  );
}
