import type { SupabaseClient } from "@supabase/supabase-js";

// "12a, 45 107b" → exercise ids (shared bank or the trainer's own exercises).
export async function exerciseIdsByNumber(supabase: SupabaseClient, raw: string) {
  const ids: string[] = [];
  for (const token of raw.split(/[\s,;]+/).filter(Boolean).slice(0, 10)) {
    const m = token.match(/^(\d+)([a-d])?$/i);
    if (!m) continue;
    let q = supabase.from("exercise").select("id").eq("number", Number(m[1])).eq("active", true);
    q = m[2] ? q.eq("variant", m[2].toLowerCase()) : q.order("variant", { nullsFirst: true });
    const { data } = await q.order("owner_id", { nullsFirst: true }).limit(1).maybeSingle();
    if (data) ids.push(data.id as string);
  }
  return [...new Set(ids)];
}
