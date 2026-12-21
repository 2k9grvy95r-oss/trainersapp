import type { IconName } from "@/components/icons";

// The six hats ("petten"), in the order they are shown. Mirrors hat_role() in the database.
export const HATS = ["player", "parent", "trainer", "club", "board", "admin"] as const;
export type Hat = (typeof HATS)[number];

const HAT_OF: Record<string, Hat> = {
  player: "player", sparring: "player", parent: "parent",
  hat_trainer: "trainer", hat_club: "club", hat_board: "board", admin: "admin",
};
export function hatOf(role: string): Hat {
  return HAT_OF[role] ?? "player";
}

// A key from before the hats ("trainer:<club>:") as the key of its hat.
const OLD: Record<string, string> = {
  trainer: "hat_trainer", head_trainer: "hat_trainer", coach: "hat_trainer", provincial_trainer: "hat_trainer",
  club_manager: "hat_club", tournament_leader: "hat_club",
  provincial_manager: "hat_board", technical_director: "hat_board", national_technical_director: "hat_board",
};
export function hatKey(key: string | null | undefined) {
  if (!key) return null;
  const [role, ...rest] = key.split(":");
  return [OLD[role] ?? role, ...rest].join(":");
}

// Tailwind needs whole class names: one set per hat.
export const HAT_STYLE: Record<Hat, { icon: IconName; soft: string; solid: string }> = {
  player: { icon: "user", soft: "bg-sky-100 text-sky-800", solid: "bg-sky-700 text-white" },
  parent: { icon: "shield", soft: "bg-violet-100 text-violet-800", solid: "bg-violet-700 text-white" },
  trainer: { icon: "trainings", soft: "bg-teal-100 text-teal-800", solid: "bg-brand text-white" },
  club: { icon: "club", soft: "bg-rose-100 text-rose-800", solid: "bg-rose-700 text-white" },
  board: { icon: "map", soft: "bg-amber-100 text-amber-800", solid: "bg-amber-700 text-white" },
  admin: { icon: "gear", soft: "bg-slate-200 text-slate-700", solid: "bg-slate-700 text-white" },
};

// Tasks one can tick per place, grouped by the hat they open ("Mensen en taken").
// The database decides who may give which task (place_tasks).
export type PlaceType = "club" | "province" | "wing" | "federation";
export const PLACE_TYPES = ["club", "province", "wing", "federation"] as const;
export const TASK_GROUPS: { hat: Hat; tasks: string[] }[] = [
  { hat: "trainer", tasks: ["trainer", "head_trainer", "coach", "provincial_trainer"] },
  {
    hat: "club",
    tasks: [
      "club_manager", "tournament_leader", "chair", "secretary", "treasurer", "board_member", "interclub_manager",
      "captain", "volunteer_coordinator", "event_manager", "materials", "integrity_officer",
    ],
  },
  {
    hat: "board",
    tasks: ["provincial_manager", "technical_director", "national_technical_director", "tournament_leader", "chair", "secretary", "treasurer", "board_member"],
  },
  { hat: "player", tasks: ["sparring"] },
];
export function taskGroups(type: PlaceType) {
  return TASK_GROUPS.filter((g) => g.hat !== (type === "club" ? "board" : "club"));
}
// Roles have their texts in "roles", functions in "clubFunctions".
export const ROLE_TASKS = new Set([
  "admin", "national_technical_director", "technical_director", "provincial_manager", "provincial_trainer", "club_manager",
  "head_trainer", "trainer", "coach", "sparring", "tournament_leader", "player", "parent",
]);
