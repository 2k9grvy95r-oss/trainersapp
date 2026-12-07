import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { Tiles } from "@/components/tiles";
import type { MyOrg } from "@/lib/club";

// "Club": one way into everything around the club (and the wing/federation boards):
// volunteers, interclub, finances and the board, plus what is personal (lineups, fees, regulations).
export default async function ClubHubPage({ searchParams }: PageProps<"/club">) {
  const sp = await searchParams;
  const t = await getTranslations("clubHub");
  const tf = await getTranslations("clubFunctions");
  const tm = await getTranslations("members");
  const tw = await getTranslations("work");
  const { supabase } = await requireUser();

  const [{ data: orgsData }, { data: lineups }, { data: fees }, { data: shifts }] = await Promise.all([
    supabase.rpc("my_orgs"),
    supabase.rpc("my_interclub_lineups"),
    supabase.rpc("my_fees"),
    supabase.rpc("my_volunteer_shifts"),
  ]);
  const orgs = (orgsData ?? []) as MyOrg[];
  const clubs = orgs.filter((o) => o.org_type === "club");
  const boards = orgs.filter((o) => o.org_type !== "club");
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

      {[...clubs, ...boards].map((o) => (
        <section key={`${o.org_type}-${o.org_id}`} className="flex flex-col gap-2">
          <h2 className="section-title">
            {o.name}
            {o.functions.length > 0 && <span className="ml-2 text-xs font-normal text-slate-500">{o.functions.map((f) => tf(f)).join(", ")}</span>}
          </h2>
          <Tiles
            items={[
              o.org_type === "club" && {
                href: o.volunteers ? `/volunteer/club/${o.org_id}` : "/volunteer",
                title: t("volunteers"),
                sub: t("volunteersSub"),
                icon: "star",
                tone: "rose",
              },
              o.org_type === "club" && {
                href: `/club/${o.org_id}/interclub`,
                title: t("interclub"),
                sub: o.interclub ? t("interclubManage") : t("interclubSub"),
                icon: "trophy",
                tone: "amber",
              },
              (o.board || o.org_type === "club") && {
                href: `/org/${o.org_type}/${o.org_id}/finance${o.board ? "" : "?tab=claims"}`,
                title: t("finance"),
                sub: o.board ? t("financeSub") : t("claimSub"),
                icon: "chart",
                tone: "teal",
              },
              o.board && { href: `/org/${o.org_type}/${o.org_id}/board`, title: t("board"), sub: t("boardSub"), icon: "groups", tone: "violet" },
              !o.board && o.functions.includes("materials") && { href: `/org/${o.org_type}/${o.org_id}/material`, title: tm("material"), sub: tm("materialSub"), icon: "list", tone: "slate" },
              o.org_type === "club" && { href: `/club/${o.org_id}/playtimes`, title: tm("playtimes"), sub: tm("playtimesSub"), icon: "play", tone: "blue" },
              o.org_type === "club" && o.admin && { href: `/club/${o.org_id}/applications`, title: tm("applications"), sub: tm("applicationsSub"), icon: "plus", tone: "slate" },
              o.org_type === "club" && o.admin && { href: `/club/${o.org_id}/tags`, title: tm("tags"), sub: tm("tagsSub"), icon: "tag", tone: "slate" },
              o.org_type === "club" && o.admin && { href: `/club/${o.org_id}/mailings`, title: tm("mailings"), sub: tm("mailingsSub"), icon: "mail", tone: "slate" },
              o.org_type === "club" && { href: `/club/${o.org_id}/activities`, title: tw("activities"), sub: tw("activitiesSub"), icon: "list", tone: "teal" },
              o.org_type === "club" && { href: `/club/${o.org_id}/apparel`, title: tw("apparel"), sub: tw("apparelSub"), icon: "tag", tone: "blue" },
              o.org_type === "club" && o.admin && { href: `/club/${o.org_id}/surveys`, title: tw("surveys"), sub: tw("surveysSub"), icon: "chat", tone: "slate" },
              o.org_type === "club" && (o.admin || o.functions.includes("integrity_officer")) && { href: `/club/${o.org_id}/certificates`, title: tw("certificates"), sub: tw("certificatesSub"), icon: "shield", tone: "slate" },
            ]}
          />
        </section>
      ))}
      {!orgs.length && <p className="card text-sm text-slate-600">{t("noClub")}</p>}
    </div>
  );
}
