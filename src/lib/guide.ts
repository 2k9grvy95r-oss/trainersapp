import type { Training, TrainingBlock } from "@/lib/trainings";

// The training guide, after the booklet that comes with the exercise cards.

export const PERIODS = ["preparation_1", "preparation_2", "competition", "transition"] as const;
export type Period = (typeof PERIODS)[number];
export const EXECUTION_FORMS = ["point", "free_play", "pyramid"] as const;
export type ExecutionForm = (typeof EXECUTION_FORMS)[number];

// "○ 6" = make the point after 6 contacts, "< 6" = free play after 6 contacts, "△" = pyramid.
export function executionLabel(form: string | null, count: number | null) {
  if (form === "point") return `○${count ? ` ${count}` : ""}`;
  if (form === "free_play") return `<${count ? ` ${count}` : ""}`;
  if (form === "pyramid") return `△${count ? ` ${count}` : ""}`;
  return null;
}

// Share of table time per kind of exercise, per period (average guide values from the booklet).
// "drills" = control and footwork together, where the booklet does not split them.
export type MixPart = "control" | "footwork" | "drills" | "tactical";
export const PERIOD_MIX: Record<Period, Partial<Record<MixPart, number>> | null> = {
  preparation_1: { drills: 70, tactical: 30 },
  preparation_2: { drills: 60, tactical: 40 },
  competition: { control: 20, footwork: 30, tactical: 50 },
  transition: null, // active rest: other sports, low volume
};

function blockKind(b: TrainingBlock): "control" | "footwork" | "tactical" | null {
  if (b.goal === "technique") return "control";
  if (b.goal === "footwork") return "footwork";
  if (b.goal === "tactics" || b.goal === "match") return "tactical";
  if (b.goal) return null; // warm-up, cool-down
  if (b.suggested_card_type === "control") return "control";
  if (b.suggested_card_type === "footwork") return "footwork";
  if (b.suggested_card_type === "tactical") return "tactical";
  return null;
}

// Advised versus planned share of table time.
export function periodMix(period: Period | null, blocks: TrainingBlock[]) {
  const target = period ? PERIOD_MIX[period] : null;
  if (!target) return null;
  const minutes = { control: 0, footwork: 0, tactical: 0 };
  for (const b of blocks) {
    const k = blockKind(b);
    if (k) minutes[k] += b.end_min - b.start_min;
  }
  const total = minutes.control + minutes.footwork + minutes.tactical;
  const pct = (m: number) => (total ? Math.round((m * 100) / total) : 0);
  const actual: Record<MixPart, number> = {
    control: pct(minutes.control),
    footwork: pct(minutes.footwork),
    drills: pct(minutes.control + minutes.footwork),
    tactical: pct(minutes.tactical),
  };
  const parts = (Object.keys(target) as MixPart[]).map((part) => ({
    part,
    target: target[part]!,
    actual: actual[part],
    off: total > 0 && Math.abs(actual[part] - target[part]!) > 15,
  }));
  return { parts, total };
}

export type Tip = { key: string; values?: Record<string, string | number> };

// Short, rule-based tips for the trainer, from the booklet's principles.
export function guideTips(training: Training & { period?: string | null }, blocks: TrainingBlock[]): Tip[] {
  const tips: Tip[] = [];
  const period = (training.period ?? null) as Period | null;
  if (!period) tips.push({ key: "choosePeriod" });
  if (period === "transition") tips.push({ key: "transition" });
  if (blocks.length && blocks[0].goal !== "warmup") tips.push({ key: "warmupFirst" });
  if (blocks.length && !blocks.some((b) => b.goal === "cooldown")) tips.push({ key: "cooldown" });

  const order = { technique: 1, footwork: 2, tactics: 3, match: 4 } as Record<string, number>;
  let highest = 0;
  for (const b of blocks) {
    const o = b.goal ? order[b.goal] : undefined;
    if (!o) continue;
    if (b.goal === "technique" && highest > 1) {
      tips.push({ key: "techniqueFirst", values: { block: b.name } });
      break;
    }
    highest = Math.max(highest, o);
  }

  for (const b of blocks) {
    const kind = blockKind(b);
    if (!kind) continue;
    const cards = b.exercises.filter((e) => e.exercise).length;
    const minutes = b.end_min - b.start_min;
    if (cards > 1 && minutes / cards < 8) tips.push({ key: "tooManyExercises", values: { block: b.name, min: Math.round(minutes / cards) } });
    else if (cards === 1 && minutes >= 18) tips.push({ key: "oneLongExercise", values: { block: b.name, min: minutes } });
    if (kind !== "tactical" && b.exercises.some((e) => e.exercise && !e.execution_form)) {
      tips.push({ key: "chooseExecution", values: { block: b.name } });
    }
  }

  const mix = periodMix(period, blocks);
  if (mix?.parts.some((p) => p.off)) tips.push({ key: "mixOff" });
  if (training.age_category === "youth") tips.push({ key: "youth" });
  if (training.level != null && training.level <= 2) tips.push({ key: "simpleServes" });
  return tips;
}
