import type { SupabaseClient } from "@supabase/supabase-js";
import { executionLabel } from "@/lib/guide";
import { exerciseLabel, withTranslations, type ExerciseRow } from "@/lib/exercises";

export const AGE_CATEGORIES = ["youth", "adults", "veterans"] as const;
export const BLOCK_GOALS = ["warmup", "technique", "footwork", "tactics", "match", "cooldown"] as const;
export const EQUIPMENT = ["robot", "multiball"] as const;
export const TRAINING_STATUS = ["draft", "planned", "given", "cancelled"] as const;

export type TrainingExercise = {
  id: string;
  position: number;
  free_text: string | null;
  remark: string | null;
  duration_min: number | null;
  execution_form: string | null;
  execution_count: number | null;
  execution: string | null;
  exercise: (ExerciseRow & { untranslated: boolean; lines: string[] }) | null;
  label: string;
};

export type TrainingBlock = {
  id: string;
  position: number;
  name: string;
  goal: (typeof BLOCK_GOALS)[number] | null;
  notes: string | null;
  start_min: number;
  end_min: number;
  suggested_card_type: string | null;
  exercises: TrainingExercise[];
};

export type Training = {
  id: string;
  group_id: string;
  trainer_id: string | null;
  co_trainer_id: string | null;
  co_trainer_rates: boolean;
  date: string;
  start_time: string | null;
  status: (typeof TRAINING_STATUS)[number];
  period: string | null;
  duration_min: number | null;
  lesson_goal: string | null;
  sub_goal: string | null;
  level: number | null;
  age_category: (typeof AGE_CATEGORIES)[number] | null;
  table_count: number | null;
  player_count: number | null;
  theme_id: string | null;
  equipment: string[];
  series_id: string | null;
  training_group: { id: string; name: string; club_id: string | null } | null;
  trainer: { full_name: string | null } | null;
  co_trainer: { full_name: string | null } | null;
  theme: { name_nl: string; name_fr: string | null; name_en: string | null } | null;
};

const TRAINING_FIELDS =
  "id, group_id, trainer_id, co_trainer_id, co_trainer_rates, date, start_time, status, period, duration_min, lesson_goal, sub_goal, level, age_category, " +
  "table_count, player_count, theme_id, equipment, series_id, training_group(id, name, club_id), " +
  "trainer:profile!training_trainer_id_fkey(full_name:display_name), co_trainer:profile!training_co_trainer_id_fkey(full_name:display_name), theme(name_nl, name_fr, name_en)";

// The ball paths of a card as short numbered lines ("A: lange opslag → VH van B").
function cardLines(e: ExerciseRow): string[] {
  const text = e.ball_paths_text ?? e.instruction ?? "";
  return text
    .split(/\n+/)
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
}

export async function loadTraining(supabase: SupabaseClient, id: string, locale: string) {
  const { data: training } = await supabase.from("training").select(TRAINING_FIELDS).eq("id", id).maybeSingle();
  if (!training) return null;

  const { data: blocks } = await supabase
    .from("training_block")
    .select(
      "id, position, name, goal, notes, start_min, end_min, suggested_card_type, " +
        "training_exercise(id, position, free_text, remark, duration_min, execution_form, execution_count, exercise(*))",
    )
    .eq("training_id", id)
    .order("position");

  type RawBlock = Omit<TrainingBlock, "exercises"> & {
    training_exercise: { id: string; position: number; free_text: string | null; remark: string | null; duration_min: number | null; execution_form: string | null; execution_count: number | null; exercise: ExerciseRow | null }[];
  };
  const raw = (blocks ?? []) as unknown as RawBlock[];
  const allExercises = raw.flatMap((b) => b.training_exercise.map((te) => te.exercise).filter((e): e is ExerciseRow => !!e));
  const translated = new Map((await withTranslations(supabase, allExercises, locale)).map((e) => [e.id, e]));

  const result: TrainingBlock[] = raw.map((b) => ({
    id: b.id,
    position: b.position,
    name: b.name,
    goal: b.goal,
    notes: b.notes,
    start_min: b.start_min,
    end_min: b.end_min,
    suggested_card_type: b.suggested_card_type,
    exercises: [...b.training_exercise]
      .sort((x, y) => x.position - y.position)
      .map((te) => {
        const ex = te.exercise ? translated.get(te.exercise.id) ?? null : null;
        return {
          id: te.id,
          position: te.position,
          free_text: te.free_text,
          remark: te.remark,
          duration_min: te.duration_min,
          execution_form: te.execution_form,
          execution_count: te.execution_count,
          execution: executionLabel(te.execution_form, te.execution_count),
          exercise: ex ? { ...ex, lines: cardLines(ex) } : null,
          label: ex ? exerciseLabel(ex) : te.free_text ?? "",
        };
      }),
  }));

  return { training: training as unknown as Training, blocks: result };
}

// Name of trainer 1 or 2 as shown in the app.
export function trainerName(p: { full_name: string | null } | null) {
  return p ? p.full_name ?? "" : "";
}

// Players of the group (for table rotation), sorted by name.
export async function groupPlayers(supabase: SupabaseClient, groupId: string) {
  const { data } = await supabase.from("group_member").select("player(id, first_name, last_name)").eq("group_id", groupId);
  const players = ((data ?? []) as unknown as { player: { id: string; first_name: string; last_name: string } | null }[])
    .map((m) => m.player)
    .filter((p): p is NonNullable<typeof p> => !!p);
  // A player can have two periods in the group: count them once.
  return [...new Map(players.map((p) => [p.id, p])).values()]
    .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
}

// Rotation: two players per table; for every next exercise everybody shifts one place,
// so partners and tables change. Players left over wait (or play with the trainer).
export function rotation(names: string[], tables: number, round: number) {
  const n = names.length;
  const shifted = n ? names.map((_, i) => names[(i + round) % n]) : [];
  const perTable: string[][] = [];
  for (let t = 0; t < tables; t++) perTable.push(shifted.slice(t * 2, t * 2 + 2));
  return { perTable, waiting: shifted.slice(tables * 2) };
}

// Scale template blocks to the chosen total duration (whole minutes, total kept exact).
export function scaleBlocks<T extends { start_min: number; end_min: number }>(blocks: T[], total: number) {
  const lengths = blocks.map((b) => b.end_min - b.start_min);
  const sum = lengths.reduce((a, b) => a + b, 0) || 1;
  const scaled = lengths.map((l) => Math.max(1, Math.round((l * total) / sum)));
  const diff = total - scaled.reduce((a, b) => a + b, 0);
  if (scaled.length) {
    const biggest = scaled.indexOf(Math.max(...scaled));
    scaled[biggest] = Math.max(1, scaled[biggest] + diff);
  }
  let start = 0;
  return blocks.map((b, i) => {
    const out = { ...b, start_min: start, end_min: start + scaled[i] };
    start += scaled[i];
    return out;
  });
}

export function themeName(theme: Training["theme"], locale: string) {
  if (!theme) return null;
  return (locale === "fr" ? theme.name_fr : locale === "en" ? theme.name_en : null) ?? theme.name_nl;
}
