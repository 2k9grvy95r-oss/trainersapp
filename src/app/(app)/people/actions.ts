"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { PLACE_TYPES, TASK_GROUPS, type PlaceType } from "@/lib/hats";

const TASKS = new Set(TASK_GROUPS.flatMap((g) => g.tasks));
const ERRORS: Record<string, string> = { "42501": "notAllowed", "22023": "invalidEmail", P0002: "unknownUser", P0003: "ownTask" };

// Give someone exactly the ticked tasks at this place; the database decides who may.
export async function saveTasks(formData: FormData) {
  const type = String(formData.get("type")) as PlaceType;
  const id = String(formData.get("id"));
  if (!PLACE_TYPES.includes(type) || !/^[0-9a-f-]{36}$/.test(id)) redirect("/");
  const path = `/people/${type}/${id}`;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");

  const user = String(formData.get("user_id") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const tasks = formData.getAll("task").map(String).filter((t) => TASKS.has(t));
  const adding = formData.get("adding") === "1";
  if ((!user && !email) || (adding && !tasks.length)) redirect(`${path}?add=1&msg=missing`);

  const { data: result, error } = await supabase.rpc("set_place_tasks", {
    p_type: type, p_id: id, p_user: user || null, p_email: email || null, p_tasks: tasks,
  });
  revalidatePath("/", "layout");
  if (error) redirect(`${path}?msg=${ERRORS[error.code] ?? "error"}`);
  redirect(`${path}?msg=${!tasks.length ? "removed" : result === "invited" ? "invited" : "saved"}`);
}
