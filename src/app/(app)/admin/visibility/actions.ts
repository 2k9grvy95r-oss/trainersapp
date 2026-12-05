"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { AREAS, LEVELS, VIS_ROLES } from "./matrix";

// Save the whole matrix: one select per role and area ("<role>.<area>").
export async function saveVisibility(formData: FormData) {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  let msg = "saved";
  for (const role of VIS_ROLES) {
    for (const area of AREAS) {
      const level = String(formData.get(`${role}.${area}`) ?? "");
      if (!LEVELS.includes(level as (typeof LEVELS)[number])) continue;
      const { data, error } = await supabase
        .from("profile_visibility")
        .update({ level, updated_at: new Date().toISOString(), updated_by: user.user?.id ?? null })
        .eq("role", role)
        .eq("area", area)
        .neq("level", level)
        .select("role");
      if (error || !data) msg = "error";
    }
  }
  revalidatePath("/", "layout");
  redirect(`/admin/visibility?msg=${msg}`);
}
