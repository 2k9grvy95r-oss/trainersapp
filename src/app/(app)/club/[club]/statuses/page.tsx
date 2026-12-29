import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { membersUrl } from "@/lib/books";
import { MembersCloud } from "@/components/members-cloud";
import { TabBack } from "@/components/tiles";
import { RuleLink } from "@/components/rule-link";
import { bookYear, rankingStrength } from "@/lib/club";
import { ageCategory, MEMBERSHIPS, VTTL_FEE_SEASON, vttlFee, type Membership } from "@/lib/member-status";
import { euro, todayBrussels } from "@/lib/volunteer";
import { saveStatuses } from "../../member-actions";

type Row = {
  id: string; first_name: string; last_name: string; ranking: string | null; birth_date: string | null;
  tabt_status: string | null; member_status: Membership | null; membership: Membership | null;
};

// What the letter of TabT means when the club chooses nothing (same rule as player.membership).
const fromTabt = (s: string | null): Membership | null => (!s ? null : s === "R" ? "reserve" : s === "V" ? "leisure" : "competition");

// The status of every member, with what the VTTL charges for it. The status decides who may play
// interclub; the lineup board warns.
export default async function StatusesPage({ params, searchParams }: PageProps<"/club/[club]/statuses">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/statuses`;
  const t = await getTranslations("memberStatus");
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: admin }, { data }] = await Promise.all([
    supabase.from("club").select("id, name, province(wing(code))").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("player").select("id, first_name, last_name, ranking, birth_date, tabt_status, member_status, membership")
      .eq("club_id", club).eq("active", true).is("deleted_at", null),
  ]);
  if (!clubRow || !admin) notFound();
  const cloud = await membersUrl(supabase, club);
  const season = bookYear(todayBrussels());
  const vttl = (clubRow.province as unknown as { wing: { code: string } | null } | null)?.wing?.code === "VTTL";
  const rows = ((data ?? []) as Row[]).sort((a, b) => rankingStrength(a.ranking) - rankingStrength(b.ranking) || a.last_name.localeCompare(b.last_name));
  const counts = MEMBERSHIPS.map((m) => {
    const members = rows.filter((r) => r.membership === m);
    return { m, n: members.length, cents: members.reduce((sum, r) => sum + (vttlFee(m, ageCategory(r.birth_date, season)) ?? 0), 0) };
  });
  const unknown = rows.filter((r) => !r.membership).length;
  const noBirth = rows.filter((r) => !r.birth_date).length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      <section className="card flex flex-col gap-2 text-sm">
        <ul className="flex flex-col gap-1">
          {counts.map(({ m, n, cents }) => (
            <li key={m} className="flex items-baseline justify-between gap-2">
              <span><span className="font-medium">{t(m)}</span> <span className="text-xs text-slate-500">{t(`${m}Help`)}</span></span>
              <span className="shrink-0 tabular-nums">{n}{vttl && n > 0 && ` · ${euro(cents, locale)}`}</span>
            </li>
          ))}
        </ul>
        {vttl && (
          <p className="flex justify-between border-t border-slate-100 pt-2 font-semibold">
            <span>{t("vttlTotal", { season: VTTL_FEE_SEASON })}</span>
            <span className="tabular-nums">{euro(counts.reduce((s, c) => s + c.cents, 0), locale)}</span>
          </p>
        )}
        {vttl && <p className="text-xs text-slate-500">{t("vttlHelp", { count: noBirth })}</p>}
        {unknown > 0 && <p className="text-xs text-slate-500">{t("unknownHelp", { count: unknown })}</p>}
      </section>

      {cloud && <MembersCloud url={cloud} />}

      <form action={saveStatuses} className="card flex flex-col gap-3 text-sm">
        <input type="hidden" name="club_id" value={club} />
        <input type="hidden" name="back" value={path} />
        <p className="text-xs text-slate-500">{t("help")} <RuleLink rule="reserveLimit" /></p>
        <ul className="flex flex-col divide-y divide-slate-100">
          {rows.map((r) => {
            const age = ageCategory(r.birth_date, season);
            const auto = fromTabt(r.tabt_status);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="font-medium">{r.first_name} {r.last_name}</span>
                  <span className="block text-xs text-slate-500">{[r.ranking, age ? t(`age_${age}`) : t("noBirthDate"), r.tabt_status === "D" && t("dual")].filter(Boolean).join(" · ")}</span>
                </span>
                <input type="hidden" name={`was_${r.id}`} value={r.member_status ?? ""} />
                <select name={`status_${r.id}`} defaultValue={r.member_status ?? ""} aria-label={t("statusOf", { name: `${r.first_name} ${r.last_name}` })} disabled={!!cloud} className="input w-full py-1 sm:w-64">
                  <option value="">{auto ? t("auto", { status: t(auto) }) : t("autoUnknown")}</option>
                  {MEMBERSHIPS.map((m) => <option key={m} value={m}>{t(m)}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
        {!cloud && <button className="btn-primary self-start">{t("save")}</button>}
      </form>
    </div>
  );
}
