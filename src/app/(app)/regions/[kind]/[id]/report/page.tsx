import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { ReportPrintButton } from "@/components/report-print-button";
import { logReportPrintOf } from "../../../../report-actions";

type Stats = {
  club_id: string;
  computed_at: string;
  players: number;
  active_players: number;
  groups: number;
  trainers: number;
  trainings: number;
  trainings_30d: number;
  attendance: number | null;
  attendance_30d: number | null;
  avg_stars: number | null;
  matches_played: number;
  matches_won: number;
  club: { name: string; province_id: string; province: { name: string; wing_id: string } | null } | null;
};

const SORTS = ["name", "players", "active", "trainings", "attendance", "stars"] as const;
type Sort = (typeof SORTS)[number];
const sortValue: Record<Exclude<Sort, "name">, (s: Stats) => number> = {
  players: (s) => s.players,
  active: (s) => s.active_players,
  trainings: (s) => s.trainings,
  attendance: (s) => s.attendance ?? -1,
  stars: (s) => Number(s.avg_stars ?? -1),
};

// Regional report: numbers per club of a province or wing, never individual players.
// Clubs alphabetical by default; the reader can sort on a number (Nico, 4 December).
export default async function RegionReportPage({ params, searchParams }: PageProps<"/regions/[kind]/[id]/report">) {
  const { kind, id } = await params;
  const sp = await searchParams;
  if (kind !== "province" && kind !== "wing") notFound();
  const sort: Sort = (SORTS as readonly string[]).includes(String(sp.sort)) ? (sp.sort as Sort) : "name";
  const t = await getTranslations("regionReport");
  const tr = await getTranslations("report");
  const tg = await getTranslations("regions");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: region } = await supabase.from(kind).select("id, name").eq("id", id).maybeSingle();
  if (!region) notFound();
  const column = kind === "province" ? "province_id" : "wing_id";
  const [{ data: rows }, { data: groups }, { data: me }] = await Promise.all([
    supabase
      .from("club_stats")
      .select("*, club!inner(name, province_id, province!inner(name, wing_id))")
      .eq(kind === "province" ? "club.province_id" : "club.province.wing_id", id),
    // Selections: the province's or wing's own groups, and for a wing also its provinces' groups.
    kind === "province"
      ? supabase.from("training_group").select("id, name, season!inner(is_current), group_member(count)").eq(column, id).eq("season.is_current", true).order("name")
      : supabase
          .from("training_group")
          .select("id, name, wing_id, province_id, season!inner(is_current), group_member(count), province(name, wing_id)")
          .eq("season.is_current", true)
          .order("name"),
    supabase.from("profile").select("full_name, email").eq("id", user!.id).maybeSingle(),
  ]);
  const stats = ((rows ?? []) as unknown as Stats[]).filter((s) => s.club);
  if (sort === "name") stats.sort((a, b) => a.club!.name.localeCompare(b.club!.name));
  else stats.sort((a, b) => sortValue[sort](b) - sortValue[sort](a) || a.club!.name.localeCompare(b.club!.name));
  const selections = ((groups ?? []) as unknown as {
    id: string;
    name: string;
    province_id?: string | null;
    wing_id?: string | null;
    group_member: { count: number }[];
    province?: { name: string; wing_id: string } | null;
  }[]).filter((g) => kind === "province" || g.wing_id === id || g.province?.wing_id === id);

  const sum = (f: (s: Stats) => number) => stats.reduce((n, s) => n + f(s), 0);
  const weighted = (f: (s: Stats) => number | null) => {
    const withValue = stats.filter((s) => f(s) != null);
    const w = withValue.reduce((n, s) => n + s.players, 0);
    return w ? withValue.reduce((n, s) => n + Number(f(s)) * s.players, 0) / w : null;
  };
  const attendance = weighted((s) => s.attendance);
  const stars = weighted((s) => (s.avg_stars == null ? null : Number(s.avg_stars)));
  const computed = stats.map((s) => s.computed_at).sort().at(-1);
  const inUse = stats.filter((s) => s.trainings_30d > 0).length;

  // Per province (wing view only).
  const provinces = new Map<string, { name: string; clubs: number; players: number; active: number; trainings: number }>();
  if (kind === "wing")
    for (const s of stats) {
      const p = provinces.get(s.club!.province_id) ?? { name: s.club!.province?.name ?? "", clubs: 0, players: 0, active: 0, trainings: 0 };
      p.clubs++;
      p.players += s.players;
      p.active += s.active_players;
      p.trainings += s.trainings;
      provinces.set(s.club!.province_id, p);
    }

  const head = (key: Sort, label: string, right = true) => (
    <th className={`py-1 ${right ? "text-right" : ""}`}>
      <Link href={`?sort=${key}`} className={`hover:text-brand print:no-underline ${sort === key ? "font-bold text-slate-900 underline" : ""}`}>
        {label}
        {sort === key && key !== "name" ? " ▼" : ""}
      </Link>
    </th>
  );

  return (
    <div className="flex flex-col gap-4 print:gap-3 print:text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/regions/${kind}/${id}`} className="text-sm text-brand hover:underline print:hidden">
            ← {region.name}
          </Link>
          <h1 className="text-2xl font-bold">
            {t("title")}: {region.name}
          </h1>
          <p className="text-sm text-slate-600">
            {t("season")}
            {computed ? ` · ${t("computed", { date: format.dateTime(new Date(computed), { dateStyle: "medium", timeStyle: "short" }) })}` : ""}
          </p>
        </div>
        <ReportPrintButton log={logReportPrintOf.bind(null, kind, id)} label={tr("pdf")} />
      </div>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [t("clubs"), String(stats.length), t("inUse", { n: inUse })],
          [t("players"), String(sum((s) => s.players)), t("activeN", { n: sum((s) => s.active_players) })],
          [t("trainings"), String(sum((s) => s.trainings)), t("last30", { n: sum((s) => s.trainings_30d) })],
          [tr("attendance"), attendance == null ? "–" : `${Math.round(attendance)}%`, stars == null ? "" : `★ ${stars.toFixed(1)}`],
        ].map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{label}</div>
            <span className="text-2xl font-bold">{value}</span>
            {sub && <div className="text-xs text-slate-500">{sub}</div>}
          </div>
        ))}
      </section>

      {kind === "wing" && provinces.size > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{t("perProvince")}</h2>
          <ul className="text-sm">
            {[...provinces.entries()]
              .sort((a, b) => a[1].name.localeCompare(b[1].name))
              .map(([pid, p]) => (
                <li key={pid}>
                  <Link href={`/regions/province/${pid}/report`} className="font-medium hover:text-brand">
                    {p.name}
                  </Link>
                  : {t("provinceLine", { clubs: p.clubs, players: p.players, active: p.active, trainings: p.trainings })}
                </li>
              ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 break-inside-avoid">
        <h2 className="font-semibold">{t("perClub")}</h2>
        {stats.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  {head("name", t("club"), false)}
                  {head("players", t("players"))}
                  {head("active", t("active"))}
                  {head("trainings", t("trainings"))}
                  {head("attendance", "%")}
                  {head("stars", "★")}
                  <th className="py-1 text-right">{t("matches")}</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={s.club_id} className="border-t border-slate-100">
                    <td className="py-1">
                      {s.club!.name}
                      {kind === "wing" && <span className="ml-1 text-xs text-slate-500">{s.club!.province?.name}</span>}
                      {s.trainings_30d === 0 && <span className="ml-1 text-xs text-amber-700">· {t("notInUse")}</span>}
                    </td>
                    <td className="py-1 text-right">{s.players}</td>
                    <td className="py-1 text-right">{s.active_players}</td>
                    <td className="py-1 text-right">{s.trainings}</td>
                    <td className="py-1 text-right">{s.attendance == null ? "–" : `${s.attendance}%`}</td>
                    <td className="py-1 text-right">{s.avg_stars == null ? "–" : Number(s.avg_stars).toFixed(1)}</td>
                    <td className="py-1 text-right">{s.matches_played ? `${s.matches_won}/${s.matches_played}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-slate-500">{t("privacyHelp")}</p>
          </div>
        ) : (
          <p className="text-sm text-slate-600">{t("noClubs")}</p>
        )}
      </section>

      {selections.length > 0 && (
        <section className="card flex flex-col gap-2 break-inside-avoid">
          <h2 className="font-semibold">{tg("groups")}</h2>
          <ul className="text-sm">
            {selections.map((g) => (
              <li key={g.id} className="flex justify-between gap-2">
                <Link href={`/groups/${g.id}/report`} className="hover:text-brand">
                  {g.name}
                  {g.province?.name ? <span className="ml-1 text-xs text-slate-500">{g.province.name}</span> : null}
                </Link>
                <span className="text-slate-500">{t("selectionPlayers", { n: g.group_member[0]?.count ?? 0 })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs text-slate-500">
        {tr("footer", { name: me?.full_name || me?.email || "", date: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
    </div>
  );
}
