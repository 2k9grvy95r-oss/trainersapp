import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { drawingUrl } from "@/lib/env";
import { PrintButton } from "@/components/print-button";
import { groupPlayers, loadTraining, rotation } from "@/lib/trainings";

// The trainer sheet in landscape, laid out like the paper template:
// a header (date, time, trainer | group, lesson goal, sub goal) and one box per block.
export default async function PrintTrainingPage({ params }: PageProps<"/trainings/[id]/print">) {
  const { id } = await params;
  const t = await getTranslations("trainings");
  const te = await getTranslations("trainingEnums");
  const format = await getFormatter();
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const loaded = await loadTraining(supabase, id, locale);
  if (!loaded) notFound();
  const { training, blocks } = loaded;
  const players = await groupPlayers(supabase, training.group_id);
  const names = players.map((p) => `${p.first_name} ${p.last_name.slice(0, 1)}.`);
  const tables = training.table_count ?? 0;

  // Variants use the drawing of their base card.
  const baseIds = blocks
    .flatMap((b) => b.exercises)
    .map((e) => e.exercise)
    .filter((e) => e && !e.drawing_path && e.base_exercise_id)
    .map((e) => e!.base_exercise_id!);
  const { data: bases } = baseIds.length
    ? await supabase.from("exercise").select("id, drawing_path").in("id", baseIds)
    : { data: [] };
  const baseDrawing = new Map((bases ?? []).map((b) => [b.id as string, b.drawing_path as string | null]));

  // One box per exercise; warm-up, cool-down and blocks without cards get one box of their own.
  // Only the table drawings (crop/), not the whole card with number and variations; warm-ups keep the full sheet.
  const cropped = (type: string, path: string | null | undefined) =>
    drawingUrl(path && type !== "warmup" ? `crop/${path}` : path);
  type Box = { key: string; title: string; minutes: string; lines: string[]; drawing: string | null; rot: string | null };
  const boxes: Box[] = [];
  let round = 0;
  for (const b of blocks) {
    const minutes = `${b.start_min}′–${b.end_min}′`;
    const cards = b.exercises.filter((e) => e.exercise);
    const free = b.exercises.filter((e) => !e.exercise).map((e) => e.free_text ?? "");
    if (!cards.length) {
      boxes.push({
        key: b.id,
        title: b.name,
        minutes,
        lines: [...(b.notes ? b.notes.split(/\n+/) : []), ...free],
        drawing: null,
        rot: null,
      });
      continue;
    }
    cards.forEach((e, i) => {
      const ex = e.exercise!;
      const r = tables > 0 && names.length ? rotation(names, tables, round++) : null;
      boxes.push({
        key: e.id,
        title: `${t("exercise")} ${e.label}${e.execution ? ` (${e.execution})` : ""}${b.goal ? ` · ${te(`blockGoal.${b.goal}`)}` : ""}`,
        minutes: i === 0 ? `${b.name} · ${minutes}` : b.name,
        lines: [...ex.lines.slice(0, 4), ...(i === 0 ? free : [])],
        drawing: cropped(ex.card_type, ex.drawing_path ?? (ex.base_exercise_id ? baseDrawing.get(ex.base_exercise_id) : null)),
        rot: r
          ? r.perTable.map((pair, k) => `${k + 1}: ${pair.join("–")}`).join("  ") + (r.waiting.length ? `  · ${r.waiting.join(", ")}` : "")
          : null,
      });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <style>{"@page { size: A4 landscape; margin: 8mm; }"}</style>
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Link href={`/trainings/${id}`} className="text-sm text-brand hover:underline">
          ← {training.training_group?.name}
        </Link>
        <PrintButton label={t("print")} />
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <div className="min-w-[960px] border border-black text-[11px] leading-tight text-black print:min-w-0">
          <div className="grid grid-cols-[1fr_2fr] border-b border-black">
            <div className="flex flex-col gap-2 border-r border-black p-2">
              <div>
                <b>{t("datum")}:</b> {format.dateTime(new Date(training.date), { dateStyle: "medium" })}
              </div>
              <div>
                <b>{t("uur")}:</b> {training.start_time?.slice(0, 5) ?? ""}
                {training.duration_min ? ` (${training.duration_min} min)` : ""}
              </div>
              <div>
                <b>{t("trainer").toUpperCase()}:</b> {training.trainer?.full_name ?? training.trainer?.email ?? ""}
              </div>
            </div>
            <div className="flex flex-col gap-2 p-2">
              <div>
                <b>{t("groupHeader")}:</b>{" "}
                {[
                  training.training_group?.name,
                  training.age_category ? te(`ageCategory.${training.age_category}`) : null,
                  training.level ? "★".repeat(training.level) : null,
                  `${training.player_count ?? players.length}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </div>
              <div>
                <b>{t("lessonGoal").toUpperCase()}:</b> {training.lesson_goal ?? ""}
              </div>
              <div>
                <b>{t("subGoal").toUpperCase()}:</b> {training.sub_goal ?? ""}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3">
            {boxes.map((box, i) => (
              <div
                key={box.key}
                className={`flex min-h-[52mm] min-w-0 break-inside-avoid flex-col gap-2 border-black p-2 ${(i + 1) % 3 ? "border-r" : ""} ${
                  i < boxes.length - (boxes.length % 3 || 3) ? "border-b" : ""
                }`}
              >
                <div className="flex flex-1 flex-col gap-1">
                  <div>
                    <b>{box.title}</b>
                    <span className="text-[10px]"> · {box.minutes}</span>
                  </div>
                  <ol className="list-decimal pl-5">
                    {box.lines.map((l, k) => (
                      <li key={k}>{l}</li>
                    ))}
                  </ol>
                  {box.rot && <div className="mt-auto text-[10px]">{box.rot}</div>}
                </div>
                {box.drawing && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={box.drawing} alt="" className="max-h-[40mm] w-full object-contain" />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
