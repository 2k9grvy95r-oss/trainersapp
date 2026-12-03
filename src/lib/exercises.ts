import type { SupabaseClient } from "@supabase/supabase-js";

export const CARD_TYPES = ["control", "footwork", "tactical", "warmup", "custom"] as const;
export const ATTACK_DEFENSE = ["attack", "defense"] as const;
export const FORMS = ["single", "combined"] as const;
export const REGULARITY = ["regular", "irregular"] as const;
export const SERVES = ["short", "long", "long_backspin", "long_topspin"] as const;

export type ExerciseRow = {
  id: string;
  owner_id: string | null;
  number: number | null;
  variant: string | null;
  base_exercise_id: string | null;
  card_type: (typeof CARD_TYPES)[number];
  title: string | null;
  attack_defense: string | null;
  form: string | null;
  regularity: string | null;
  serves: string[];
  ball_paths_text: string | null;
  repeat_from: string | null;
  instruction: string | null;
  variation_text: string | null;
  level: number | null;
  duration_min: number | null;
  remarks: string | null;
  drawing_path: string | null;
};

export function exerciseLabel(e: Pick<ExerciseRow, "number" | "variant" | "title">) {
  if (e.number != null) return `${e.number}${e.variant ?? ""}`;
  return e.title ?? "—";
}

export const CARD_COLORS: Record<string, string> = {
  control: "bg-card-control text-slate-900",
  footwork: "bg-card-footwork text-slate-900",
  tactical: "bg-card-tactical text-white",
  warmup: "bg-emerald-200 text-slate-900",
  custom: "bg-slate-200 text-slate-900",
};

type TranslatedFields = Partial<
  Pick<ExerciseRow, "title" | "instruction" | "ball_paths_text" | "repeat_from" | "variation_text" | "remarks">
>;

// Dutch is the source; for FR/EN overlay the translation and flag missing ones.
export async function withTranslations<T extends { id: string } & TranslatedFields>(
  supabase: SupabaseClient,
  rows: T[],
  locale: string,
): Promise<(T & { untranslated: boolean })[]> {
  if (locale === "nl" || rows.length === 0) return rows.map((r) => ({ ...r, untranslated: false }));
  const { data } = await supabase
    .from("exercise_translation")
    .select("exercise_id, title, instruction, ball_paths_text, repeat_from, variation_text, remarks")
    .eq("locale", locale)
    .in("exercise_id", rows.map((r) => r.id));
  const byId = new Map((data ?? []).map((t) => [t.exercise_id as string, t]));
  return rows.map((r) => {
    const t = byId.get(r.id);
    if (!t) return { ...r, untranslated: true };
    const merged = { ...r, untranslated: false } as T & { untranslated: boolean };
    for (const key of ["title", "instruction", "ball_paths_text", "repeat_from", "variation_text", "remarks"] as const) {
      if (key in r && t[key]) (merged as Record<string, unknown>)[key] = t[key];
    }
    return merged;
  });
}
