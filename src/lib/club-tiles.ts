import { getTranslations } from "next-intl/server";
import type { Tile } from "@/components/tiles";
import type { MyOrg } from "@/lib/club";

const list = (items: (Tile | false)[]) => items.filter(Boolean) as Tile[];

// The parts of a club (or a wing/federation board) as tiles, split in what comes with my
// tasks there and what every member can open.
export async function orgTiles(o: MyOrg, opts: { people?: boolean; tournaments?: boolean } = {}) {
  const [t, tm, tw, tp, ts, to, tl] = await Promise.all([
    getTranslations("clubHub"), getTranslations("members"), getTranslations("work"), getTranslations("people"), getTranslations("memberStatus"), getTranslations("open"), getTranslations("clubLink"),
  ]);
  const club = o.org_type === "club";
  const org = `/org/${o.org_type}/${o.org_id}`;
  const path = `/club/${o.org_id}`;
  const mine = list([
    !!opts.tournaments && { href: "/tournaments", title: t("tournaments"), sub: t("tournamentsSub"), icon: "trophy", tone: "amber" },
    o.money && { href: `${org}/finance`, title: t("finance"), sub: t("financeSub"), icon: "chart", tone: "teal" },
    club && o.interclub && { href: `${path}/interclub`, title: t("interclub"), sub: t("interclubManage"), icon: "star", tone: "amber" },
    club && o.volunteers && { href: `/volunteer/club/${o.org_id}`, title: t("volunteers"), sub: t("volunteersSub"), icon: "user", tone: "rose" },
    o.board && { href: `${org}/board`, title: t("board"), sub: t("boardSub"), icon: "book", tone: "violet" },
    o.board && !o.money && { href: `${org}/finance`, title: t("finance"), sub: t("financeSub"), icon: "chart", tone: "teal" },
    !o.board && o.functions.includes("materials") && { href: `${org}/material`, title: tm("material"), sub: tm("materialSub"), icon: "list", tone: "slate" },
    !!opts.people && { href: `/people/${o.org_type}/${o.org_id}`, title: tp("title"), sub: tp("tileSub"), icon: "groups", tone: "blue" },
  ]);
  // Used less often: only on the Club screen, not on the home screen.
  const extra = list([
    club && o.admin && { href: `${path}/applications`, title: tm("applications"), sub: tm("applicationsSub"), icon: "plus", tone: "slate" },
    club && o.admin && { href: `${path}/statuses`, title: ts("title"), sub: ts("tileSub"), icon: "user", tone: "slate" },
    club && o.admin && { href: `${path}/tags`, title: tm("tags"), sub: tm("tagsSub"), icon: "tag", tone: "slate" },
    club && o.admin && { href: `${path}/mailings`, title: tm("mailings"), sub: tm("mailingsSub"), icon: "mail", tone: "slate" },
    club && o.admin && { href: `${path}/surveys`, title: tw("surveys"), sub: tw("surveysSub"), icon: "chat", tone: "slate" },
    club && o.admin && { href: `${path}/link`, title: tl("title"), sub: tl("tileSub"), icon: "copy", tone: "slate" },
    club && (o.admin || o.functions.includes("integrity_officer")) && { href: `${path}/certificates`, title: tw("certificates"), sub: tw("certificatesSub"), icon: "shield", tone: "slate" },
  ]);
  const everyone = club
    ? list([
        { href: `${path}/news`, title: to("news"), sub: to("newsSub"), icon: "chat", tone: "rose" },
        { href: `${path}/activities`, title: tw("activities"), sub: tw("activitiesSub"), icon: "trainings", tone: "teal" },
        !o.volunteers && { href: "/volunteer", title: t("volunteers"), sub: t("volunteersSub"), icon: "user", tone: "rose" },
        !o.interclub && { href: `${path}/interclub`, title: t("interclub"), sub: t("interclubSub"), icon: "star", tone: "amber" },
        { href: `${path}/playtimes`, title: tm("playtimes"), sub: tm("playtimesSub"), icon: "play", tone: "blue" },
        { href: `${path}/ladder`, title: to("ladder"), sub: to("ladderSub"), icon: "trophy", tone: "amber" },
        { href: `${path}/apparel`, title: tw("apparel"), sub: tw("apparelSub"), icon: "tag", tone: "blue" },
        !o.board && { href: `${org}/finance?tab=claims`, title: t("claim"), sub: t("claimSub"), icon: "copy", tone: "slate" },
      ])
    : [];
  return { mine, extra, everyone };
}
