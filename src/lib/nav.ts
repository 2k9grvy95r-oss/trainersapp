import type { IconName } from "@/components/icons";
import type { AppContext } from "@/lib/context";

export type NavItem = { href: string; key: string; icon: IconName };

const HOME: NavItem = { href: "/", key: "home", icon: "home" };
const TRAININGS: NavItem = { href: "/trainings", key: "trainings", icon: "trainings" };
const EXERCISES: NavItem = { href: "/exercises", key: "exercises", icon: "exercises" };
const PLAYERS: NavItem = { href: "/groups", key: "players", icon: "groups" };
const MATCHES: NavItem = { href: "/matches", key: "matches", icon: "trophy" };
const TACTICS: NavItem = { href: "/tactics", key: "tactics", icon: "board" };
const AGENDA: NavItem = { href: "/agenda", key: "agenda", icon: "trainings" };

// The bottom bar follows the profile chosen at the top: each role gets the
// four or five places it really uses. Settings live under the initials (/me).
export function navFor(ctx: AppContext | null): NavItem[] {
  if (!ctx) return [HOME, EXERCISES, { href: "/me", key: "me", icon: "user" }];
  const own = ctx.player_id ? { href: `/players/${ctx.player_id}`, icon: "user" as const } : null;
  switch (ctx.role) {
    case "player":
      return [HOME, AGENDA, MATCHES, ...(own ? [{ ...own, key: "myProfile" }] : [])];
    case "parent":
      return [HOME, AGENDA, MATCHES, ...(own ? [{ ...own, key: "myChild" }] : [])];
    case "sparring":
      return [HOME, AGENDA, EXERCISES, ...(own ? [{ ...own, key: "myProfile" }] : [])];
    case "coach":
      return [HOME, MATCHES, TACTICS, PLAYERS, EXERCISES];
    case "tournament_leader":
      return [HOME, { href: "/tournaments", key: "tournaments", icon: "trophy" }];
    case "club_manager":
      return [HOME, TRAININGS, PLAYERS, MATCHES, ...(ctx.scope_id ? [{ href: `/clubs/${ctx.scope_id}`, key: "club", icon: "club" as const }] : [])];
    case "provincial_manager":
    case "technical_director":
    case "national_technical_director":
      return [HOME, { href: "/regions", key: "region", icon: "map" }, PLAYERS, MATCHES, EXERCISES];
    case "admin":
      return [HOME, TRAININGS, EXERCISES, MATCHES, { href: "/admin", key: "admin", icon: "gear" }];
    default:
      // trainer, head trainer, provincial trainer
      return [HOME, TRAININGS, EXERCISES, PLAYERS, MATCHES];
  }
}
