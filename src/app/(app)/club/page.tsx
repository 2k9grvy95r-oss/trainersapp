import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { Tiles } from "@/components/tiles";
import type { MyOrg } from "@/lib/club";
import { orgTiles } from "@/lib/club-tiles";
import { getCurrentContext, hasTask } from "@/lib/context";

// "Club": one way into everything around the club (and the wing/federation boards):
// volunteers, interclub, finances and the board, plus what is personal (lineups, fees, regulations).
export default async function ClubHubPage({ searchParams }: PageProps<"/club">) {
  const sp = await searchParams;
  const t = await getTranslations("clubHub");
  const tf = await getTranslations("clubFunctions");
  const tw = await getTranslations("work");
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user.id);

  const [{ data: orgsData }, { data: lineups }, { data: fees }, { data: shifts }] = await Promise.all([
    supabase.rpc("my_orgs"),
    supabase.rpc("my_interclub_lineups"),
    supabase.rpc("my_fees"),
    supabase.rpc("my_volunteer_shifts"),
  ]);
  const orgs = (orgsData ?? []) as MyOrg[];
  // Tasks belong to the club or board hat; with another hat on this screen shows what every member has.
  const working = !current || ["club", "board", "admin"].includes(current.hat);
  const place = current && ["club", "board"].includes(current.hat) ? current.scope_id : null;
  const shown = [...orgs.filter((o) => o.org_type === "club"), ...orgs.filter((o) => o.org_type !== "club")]
    .filter((o) => (place ? o.org_id === place : working || o.org_type === "club"));
  const manager = hasTask(current, ["club_manager"]);
  const tiles = await Promise.all(shown.map(async (o) => {
    const { mine, extra, everyone } = await orgTiles(o, { people: o.org_type === "club" ? manager : o.admin, tournaments: manager || hasTask(current, ["tournament_leader", ...(o.org_type === "club" ? [] : ["chair", "secretary", "technical_director", "national_technical_director"])]) });
    return working ? [...mine, ...extra, ...everyone] : everyone;
  }));
  const pendingLineups = ((lineups ?? []) as { status: string }[]).filter((l) => l.status === "pending").length;
  const openFees = ((fees ?? []) as { paid_at: string | null }[]).filter((f) => !f.paid_at).length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="page-sub">{t("sub")}</p>
      </div>
      <Flash msg={sp.msg} />

      <section className="flex flex-col gap-2">
        <h2 className="section-title">{t("mine")}</h2>
        <Tiles
          items={[
            { href: "/volunteer", title: t("volunteers"), sub: t("shifts", { count: (shifts ?? []).length }), icon: "star", tone: "rose" },
            { href: "/club/lineups", title: t("myLineups"), sub: pendingLineups ? t("toConfirm", { count: pendingLineups }) : t("myLineupsSub"), icon: "trophy", tone: pendingLineups ? "amber" : "teal", badge: pendingLineups },
            { href: "/club/fees", title: t("myFees"), sub: openFees ? t("openFees", { count: openFees }) : t("myFeesSub"), icon: "tag", tone: openFees ? "amber" : "slate", badge: openFees },
            { href: "/club/documents", title: t("documents"), sub: t("documentsSub"), icon: "book", tone: "blue" },
            { href: "/camps", title: tw("camps"), sub: tw("campsTile"), icon: "map", tone: "violet" },
          ]}
        />
      </section>

      {shown.map((o, n) => (
        <section key={`${o.org_type}-${o.org_id}`} className="flex flex-col gap-2">
          <h2 className="section-title">
            {o.name}
            {working && o.functions.length > 0 && <span className="ml-2 text-xs font-normal text-slate-500">{o.functions.map((f) => tf(f)).join(", ")}</span>}
          </h2>
          <Tiles items={tiles[n]} />
        </section>
      ))}
      {!shown.length && <p className="card text-sm text-slate-600">{t("noClub")}</p>}
    </div>
  );
}
