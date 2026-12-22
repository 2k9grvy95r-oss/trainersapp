import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { matchView, type State } from "@/lib/tournament/engine.ts";
import { saveUmpireResult } from "../actions";

// "You are umpire": the result of one match, entered on the phone of the player who umpires it.
export default async function UmpirePage({ params, searchParams }: PageProps<"/umpire/[match]">) {
  const { match } = await params;
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const t = await getTranslations("myTournaments");
  const { supabase } = await requireUser();
  const { data } = one(sp.done) || !/^[0-9a-f-]{36}$/.test(match) ? { data: null } : await supabase.rpc("tournament_umpire_state", { p_match: match });

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="page-title">{t("umpireTitle")}</h1>
        <p role="status" className="card">{one(sp.done) ? t("saved") : t("notUmpire")}</p>
        <Link href="/agenda" className="btn-secondary self-start">{t("toAgenda")}</Link>
      </div>
    );
  }
  const m = matchView(data as State, match);
  const kept = one(sp.sets).split(",").map((x) => x.split("-"));
  const names = [m.player1?.name ?? "", m.player2?.name ?? ""];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("umpireTitle")}</h1>
        <p className="text-sm text-slate-600">{[m.table_no && t("table", { n: m.table_no }), m.series, m.stage].filter(Boolean).join(" · ")}</p>
      </div>
      {one(sp.err) && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{one(sp.err)}</p>}
      <form action={saveUmpireResult} className="card flex max-w-md flex-col gap-3">
        <input type="hidden" name="match_id" value={match} />
        <div className="grid grid-cols-[3rem_1fr_1fr] items-end gap-2 font-bold">
          <span />
          {names.map((n, i) => <span key={i} className="leading-tight">{n}</span>)}
        </div>
        {m.handicap && <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">{t("handicapHelp", { a: m.handicap[0], b: m.handicap[1] })}</p>}
        {Array.from({ length: m.best_of }, (_, i) => (
          <div key={i} className="grid grid-cols-[3rem_1fr_1fr] items-center gap-2">
            <span className="text-sm text-slate-500">{t("set", { n: i + 1 })}</span>
            {(["a", "b"] as const).map((side, k) => (
              <input key={side} name={`${side}${i}`} inputMode="numeric" pattern="[0-9]{0,2}" maxLength={2} defaultValue={kept[i]?.[k] ?? ""}
                aria-label={`${t("set", { n: i + 1 })} ${names[k]}`} className="input w-full text-center text-xl font-bold" />
            ))}
          </div>
        ))}
        <p className="text-xs text-slate-500">{t("setsHelp")}</p>
        <button className="btn-primary py-3">{t("save")}</button>
      </form>
    </div>
  );
}
