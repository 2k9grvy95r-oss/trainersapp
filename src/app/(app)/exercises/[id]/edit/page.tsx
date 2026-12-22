import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { parseBoard } from "@/lib/board";
import { ExerciseForm } from "../../exercise-form";
import { deleteExercise, updateExercise } from "../../form-actions";

// Change an exercise made in the app (imported cards of the book stay as they are).
export default async function EditExercisePage({ params, searchParams }: PageProps<"/exercises/[id]/edit">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("exerciseForm");
  const { supabase } = await requireUser();
  const [{ data }, { data: canEdit }] = await Promise.all([
    supabase.from("exercise").select("id, title, card_type, attack_defense, level, duration_min, instruction, ball_paths_text, remarks, board, source").eq("id", id).maybeSingle(),
    supabase.rpc("can_edit_exercise", { p_exercise: id }),
  ]);
  if (!data || !canEdit || data.source === "import") notFound();
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link href={`/exercises/${id}`} className="text-sm text-slate-600">← {data.title}</Link>
        <h1 className="page-title">{t("editTitle")}</h1>
      </div>
      <Flash msg={msg} />
      <ExerciseForm action={updateExercise} values={{ ...data, board: parseBoard(data.board) }} />
      <form action={deleteExercise} data-confirm className="border-t border-slate-200 pt-3">
        <input type="hidden" name="id" value={id} />
        <button className="text-sm text-red-700 hover:underline">{t("delete")}</button>
      </form>
    </div>
  );
}
