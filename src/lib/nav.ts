import { hasTask, TRAINING_ROLES, type AppContext } from "@/lib/context";
import type { NavItem } from "@/lib/nav-active";

const HOME: NavItem = { href: "/", key: "home", icon: "home" };
const TRAININGS: NavItem = { href: "/trainings", key: "trainings", icon: "trainings" };
const EXERCISES: NavItem = { href: "/exercises", key: "exercises", icon: "exercises" };
const PLAYERS: NavItem = { href: "/groups", key: "players", icon: "groups" };
const MATCHES: NavItem = { href: "/matches", key: "matches", icon: "trophy" };
const TACTICS: NavItem = { href: "/tactics", key: "tactics", icon: "board" };
const AGENDA: NavItem = { href: "/agenda", key: "agenda", icon: "trainings" };
const NUMBERS: NavItem = { href: "/overview", key: "numbers", icon: "chart" };
const TOURNAMENTS: NavItem = { href: "/tournaments", key: "tournaments", icon: "trophy" };
const CLUB: NavItem = { href: "/club", key: "club", icon: "club" };

// The menu follows the chosen hat and the tasks one has with it.
//   bar  = the four or five places of the bottom bar on a phone
//   side = the side menu on a laptop, where there is room for everything
export function navFor(ctx: AppContext | null): { bar: NavItem[]; side: NavItem[] } {
  if (!ctx) {
    const bar = [HOME, EXERCISES, { href: "/me", key: "me", icon: "user" as const }];
    return { bar, side: bar };
  }
  const own = (key: string): NavItem[] => (ctx.player_id ? [{ href: `/players/${ctx.player_id}`, key, icon: "user" }] : []);
  const full = (bar: NavItem[], ...more: NavItem[]) => ({ bar, side: [...bar, ...more] });
  const scope = ctx.scope_id;

  switch (ctx.hat) {
    case "player":
      return ctx.role === "sparring"
        ? full([HOME, AGENDA, EXERCISES], CLUB)
        : full([HOME, AGENDA, MATCHES, ...own("myProfile")], NUMBERS, EXERCISES, CLUB);
    case "parent":
      return full([HOME, AGENDA, MATCHES, ...own("myChild")], NUMBERS, CLUB);
    case "trainer":
      return hasTask(ctx, TRAINING_ROLES)
        ? full([HOME, TRAININGS, MATCHES, PLAYERS, EXERCISES], TACTICS, NUMBERS, CLUB)
        : full([HOME, MATCHES, PLAYERS, TACTICS, EXERCISES], NUMBERS, CLUB);
    case "admin":
      return full([HOME, TRAININGS, EXERCISES, MATCHES, { href: "/admin", key: "admin", icon: "gear" }], PLAYERS, TOURNAMENTS, TACTICS, CLUB);
    case "club": {
      const manager = hasTask(ctx, ["club_manager"]);
      const does = (...tasks: string[]) => manager || hasTask(ctx, tasks);
      // Most used first: the bottom bar shows the first three, the rest is under "Meer".
      const work: (NavItem | false)[] = [
        manager && { href: `/clubs/${scope}`, key: "members", icon: "groups" },
        does("tournament_leader") && TOURNAMENTS,
        does("treasurer", "chair") && { href: `/org/club/${scope}/finance`, key: "finance", icon: "chart" },
        does("interclub_manager", "captain") && { href: `/club/${scope}/interclub`, key: "teams", icon: "star" },
        does("volunteer_coordinator", "event_manager", "chair") && { href: `/volunteer/club/${scope}`, key: "volunteers", icon: "user" },
        does("chair", "secretary", "treasurer", "board_member") && { href: `/org/club/${scope}/board`, key: "boardRoom", icon: "book" },
        hasTask(ctx, ["materials"]) && { href: `/org/club/${scope}/material`, key: "material", icon: "list" },
        hasTask(ctx, ["integrity_officer"]) && { href: `/club/${scope}/certificates`, key: "certificates", icon: "shield" },
        { href: `/club/${scope}/activities`, key: "calendar", icon: "trainings" },
      ];
      const items = work.filter((x): x is NavItem => !!x);
      const more: NavItem = { href: "/club", key: "more", icon: "more" };
      return {
        bar: [HOME, ...items.slice(0, 3), more],
        side: [
          HOME,
          ...items,
          ...(manager ? [TRAININGS, PLAYERS, MATCHES, { href: `/people/club/${scope}`, key: "people", icon: "user" as const }] : []),
          { ...more, key: "allClub" },
        ],
      };
    }
    case "board": {
      const sport = hasTask(ctx, ["provincial_manager", "technical_director", "national_technical_director"]);
      const office = hasTask(ctx, ["chair", "secretary", "treasurer", "board_member"]);
      const organises = sport || hasTask(ctx, ["chair", "secretary", "tournament_leader"]);
      const org = `/org/${ctx.scope_type}/${scope}`;
      const region: NavItem[] = sport ? [{ href: "/regions", key: "region", icon: "map" }, PLAYERS, MATCHES] : [];
      const board: NavItem[] = office
        ? [{ href: `${org}/finance`, key: "finance", icon: "chart" }, { href: `${org}/board`, key: "boardRoom", icon: "book" }]
        : [];
      const rest: NavItem[] = [...(sport ? [EXERCISES] : []), ...(organises ? [TOURNAMENTS] : []), ...(sport ? [NUMBERS] : []), CLUB];
      const all = [HOME, ...region, ...board, ...rest];
      return { bar: all.slice(0, 5), side: all };
    }
  }
}
