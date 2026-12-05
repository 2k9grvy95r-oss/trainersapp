import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { flag } from "@/lib/countries";

type Opponent = { member: string; name: string | null; ranking: string | null; played: number; won: number; last_date: string; country: string | null };

// Every opponent of a player (interclub and tournaments, this and earlier seasons) with the balance.
export default async function OpponentsPage({ params, searchParams }: PageProps<"/players/[id]/h2h">) {
  const { id } = await params;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  const t = await getTranslations("h2h");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: player } = await supabase.from("player").select("id, first_name, last_name, ranking").eq("id", id).maybeSingle();
  if (!player) notFound();
  const { data } = await supabase.rpc("player_opponents", { p_player: id });
  const all = (data ?? []) as Opponent[];
  const list = q ? all.filter((o) => (o.name ?? "").toLowerCase().includes(q)) : all;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/players/${id}`} className="text-sm text-brand hover:underline">
          ← {player.first_name} {player.last_name}
        </Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{t("help")}</p>
      </div>
      <form className="flex gap-2">
        <input name="q" defaultValue={q} placeholder={t("search")} aria-label={t("search")} className="input flex-1" />
        <button className="btn-secondary">{t("searchButton")}</button>
      </form>
      {!list.length && <p className="card text-sm text-slate-600">{t("none")}</p>}
      <ul className="card flex flex-col divide-y divide-slate-100 p-0">
        {list.map((o) => {
          const lost = o.played - o.won;
          return (
            <li key={o.member}>
              <Link href={`/players/${id}/h2h/${encodeURIComponent(o.member)}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {o.country ? `${flag(o.country)} ` : ""}
                    {o.name ?? t("unknown")} {o.ranking && <span className="font-mono text-xs text-slate-500">{o.ranking}</span>}
                  </span>
                  <span className="text-xs text-slate-500">
                    {t("last", { date: format.dateTime(new Date(o.last_date), { dateStyle: "medium" }) })}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="font-bold text-emerald-700">{o.won}</span>
                  <span className="text-slate-400"> – </span>
                  <span className="font-bold text-red-700">{lost}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
