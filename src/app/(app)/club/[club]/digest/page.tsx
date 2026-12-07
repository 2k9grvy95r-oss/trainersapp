import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { addDaysIso, dayDate, todayBrussels } from "@/lib/volunteer";
import { sendDigest } from "../../actions";

type DigestMatch = {
  id: string; date: string; week: string | null; team: string | null; opponent: string | null; is_home: boolean | null;
  score: string | null; division: string | null; players: { name: string; ranking: string | null; won: number; played: number }[];
};

function monday(d: string) {
  const day = dayDate(d).getUTCDay();
  return addDaysIso(d, day === 0 ? -6 : 1 - day);
}

// Weekdigest (as in MyXNet): the club's interclub results of one week, with the games of our
// players. Every member can read and print it; the interclubleider sends it to all members.
export default async function DigestPage({ params, searchParams }: PageProps<"/club/[club]/digest">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/digest`;
  const t = await getTranslations("competition");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  // Default: last week (the digest goes out after the weekend).
  const from = monday(typeof sp.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : addDaysIso(todayBrussels(), -7));
  const to = addDaysIso(from, 6);

  const [{ data: clubRow }, { data: manage }, { data }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("can_manage_interclub", { p_club: club }),
    supabase.rpc("interclub_digest", { p_club: club, p_from: from, p_to: to }),
  ]);
  if (!clubRow || data === null) notFound();
  const matches = (data ?? []) as DigestMatch[];
  const day = (d: string) => format.dateTime(dayDate(d), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const result = (m: DigestMatch) => {
    const [a, b] = (m.score ?? "").split("-").map((x) => Number(x));
    if (!Number.isFinite(a) || !Number.isFinite(b) || m.is_home === null) return null;
    const ours = m.is_home ? a : b;
    const theirs = m.is_home ? b : a;
    return ours > theirs ? "won" : ours < theirs ? "lost" : "draw";
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("digestTitle")}</h1>
        <p className="page-sub">{clubRow.name} · {day(from)} – {day(to)}</p>
      </div>
      <div className="print:hidden">
        <TabBack href={`/club/${club}/interclub`} label={t("interclub")} tab={null} />
      </div>
      <Flash msg={sp.msg} />
      <div className="flex items-center justify-between text-sm print:hidden">
        <Link href={`${path}?from=${addDaysIso(from, -7)}`} className="chip">← {t("prevWeek")}</Link>
        <Link href={`${path}?from=${addDaysIso(from, 7)}`} className="chip">{t("nextWeek")} →</Link>
      </div>

      {matches.length === 0 && <p className="card text-sm text-slate-600">{t("noResults")}</p>}
      {matches.map((m) => {
        const r = result(m);
        return (
          <section key={m.id} className="card flex flex-col gap-1 text-sm break-inside-avoid">
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-semibold">{m.team} – {m.opponent}</div>
              <span className={`chip text-xs ${r === "won" ? "bg-emerald-600 text-white" : r === "lost" ? "bg-red-600 text-white" : ""}`}>
                {m.score ?? t("noScore")}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {day(m.date)} · {m.is_home ? t("home") : t("away")}{m.division ? ` · ${m.division}` : ""}
            </div>
            {m.players.length > 0 && (
              <ul className="mt-1">
                {m.players.map((p) => (
                  <li key={p.name}>
                    {p.name}{p.ranking ? <span className="text-slate-500"> ({p.ranking})</span> : null}: {t("wonOf", { won: p.won, played: p.played })}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <div className="flex flex-wrap gap-2 print:hidden">
        <PrintButton label={t("print")} />
        {manage && matches.length > 0 && (
          <form action={sendDigest}>
            <input type="hidden" name="club_id" value={club} />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="to" value={to} />
            <input type="hidden" name="back" value={`${path}?from=${from}`} />
            <button className="btn-secondary">{t("sendDigest")}</button>
          </form>
        )}
      </div>
      {manage && <p className="text-xs text-slate-500 print:hidden">{t("sendDigestHelp")}</p>}
    </div>
  );
}
