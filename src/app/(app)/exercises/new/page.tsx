import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { ExerciseForm } from "../exercise-form";
import { createExercise } from "../form-actions";

export default async function NewExercisePage({ searchParams }: PageProps<"/exercises/new">) {
  const { msg } = await searchParams;
  const t = await getTranslations("exerciseForm");
  const tx = await getTranslations("exercise");
  const { supabase } = await requireUser();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link href="/exercises" className="text-sm text-slate-600">← {tx("back")}</Link>
        <h1 className="page-title">{t("newTitle")}</h1>
      </div>
      <Flash msg={msg} />
      <ExerciseForm action={createExercise} isAdmin={!!isAdmin} />
    </div>
  );
}
