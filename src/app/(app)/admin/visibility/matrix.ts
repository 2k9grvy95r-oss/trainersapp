// Roles and areas of the "what does each profile see" matrix (table profile_visibility).
export const VIS_ROLES = [
  "player", "parent", "sparring", "trainer", "head_trainer", "coach", "club_manager",
  "provincial_trainer", "provincial_manager", "technical_director", "national_technical_director",
] as const;
export const AREAS = ["players", "groups", "matches", "reports"] as const;
export const LEVELS = ["none", "own", "scope"] as const;
// Player and parent only ever see their own; "scope" makes no sense for them.
export const OWN_ONLY = new Set<string>(["player", "parent", "sparring"]);
