"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchBelgianHolidays } from "@/lib/holidays";
import { isIsoDate } from "@/lib/recurrence";

const done = (msg: string) => {
  revalidatePath("/admin/holidays");
  redirect(`/admin/holidays?msg=${msg}`);
};

// Fetch public and school holidays of Belgium now (also done monthly by a workflow).
export async function fetchHolidaysNow() {
  const supabase = await createClient();
  let msg = "holidaysFetched";
  try {
    const { from, to, pub, school } = await fetchBelgianHolidays();
    const { error } = await supabase.rpc("import_holidays", { p_public: pub, p_school: school, p_from: from, p_to: to });
    if (error) msg = error.code === "42501" ? "notAllowed" : "error";
  } catch {
    msg = "holidaysFetchFailed";
  }
  done(msg);
}

// A holiday the source misses (e.g. a school holiday that is not in the list yet).
export async function addHoliday(formData: FormData) {
  const supabase = await createClient();
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const starts = get("starts_on");
  const ends = get("ends_on") || starts;
  const kind = get("kind");
  const community = get("community");
  if (!isIsoDate(starts) || !isIsoDate(ends) || ends < starts || !get("name") || !["public", "school"].includes(kind) || !["all", "nl", "fr", "de"].includes(community)) {
    done("missing");
  }
  const { error } = await supabase.from("holiday").insert({
    kind,
    community,
    starts_on: starts,
    ends_on: ends,
    name_nl: get("name").slice(0, 120),
    manual: true,
  });
  done(error ? (error.code === "42501" ? "notAllowed" : "error") : "saved");
}

export async function removeHoliday(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("holiday").delete().eq("id", String(formData.get("id") ?? ""));
  done(error ? "error" : "removed");
}
