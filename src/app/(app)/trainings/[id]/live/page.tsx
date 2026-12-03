import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { LiveTimer } from "@/components/live-timer";
import { loadTraining } from "@/lib/trainings";

// Giving the training on the phone: a timer per block with the exercises of that block.
export default async function LiveTrainingPage({ params }: PageProps<"/trainings/[id]/live">) {
  const { id } = await params;
  const t = await getTranslations("trainings");
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;

  const timerBlocks = blocks.map((b) => ({
    id: b.id,
    name: b.name,
    minutes: Math.max(1, b.end_min - b.start_min),
    lines: [
      ...(b.notes ? b.notes.split(/\n+/) : []),
      ...b.exercises.map((e) =>
        e.exercise ? `${t("exercise")} ${e.label}${e.execution ? ` (${e.execution})` : ""}: ${e.exercise.lines.slice(0, 2).join(" / ")}` : e.free_text ?? "",
      ),
    ],
  }));
  // next-intl placeholders are filled in on the client.
  const raw = (key: string) => t.raw(key) as string;

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/trainings/${id}`} className="text-sm text-brand hover:underline">
        ← {training.training_group?.name}
      </Link>
      {training.lesson_goal && <p className="font-medium">{training.lesson_goal}</p>}
      <LiveTimer
        blocks={timerBlocks}
        labels={{
          start: t("start"),
          pause: t("pause"),
          next: t("next"),
          prev: t("prev"),
          reset: t("reset"),
          finished: t("finished"),
          blockOf: raw("blockOf"),
          nextBlock: raw("nextBlock"),
        }}
      />
    </div>
  );
}
