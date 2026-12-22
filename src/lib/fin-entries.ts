import type { SupabaseClient } from "@supabase/supabase-js";

export type FinEntry = {
  id: string; entry_date: string; description: string; kind: "income" | "expense"; amount_cents: number; account: string;
  document_url: string | null; category: { name: string } | null; event: { title: string } | null;
};

// All bookings between two dates, oldest first. Supabase gives at most 1000 rows at a time.
export async function loadEntries(supabase: SupabaseClient, type: string, org: string, from: string | null, to: string) {
  const all: FinEntry[] = [];
  for (let start = 0; ; start += 1000) {
    let query = supabase
      .from("fin_entry")
      .select("id, entry_date, description, kind, amount_cents, account, document_url, category:fin_category(name), event:volunteer_event(title)")
      .eq("org_type", type)
      .eq("org_id", org)
      .lte("entry_date", to);
    if (from) query = query.gte("entry_date", from);
    const { data, error } = await query.order("entry_date").order("created_at").order("id").range(start, start + 999);
    if (error) throw error;
    all.push(...((data ?? []) as unknown as FinEntry[]));
    if ((data ?? []).length < 1000) return all;
  }
}

// Money on the bank and in cash after these bookings.
export function balanceAfter(entries: FinEntry[], opening: { bank: number; cash: number }) {
  const out = { ...opening };
  for (const e of entries) out[e.account === "cash" ? "cash" : "bank"] += e.kind === "income" ? e.amount_cents : -e.amount_cents;
  return out;
}
