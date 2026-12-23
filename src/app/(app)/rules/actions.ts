"use server";

import { client, done, errMsg, int, uuidOrNull } from "@/lib/form-actions";
import { BOOKS, RULES, ruleSeason } from "@/lib/rules";
import { todayBrussels } from "@/lib/volunteer";

// The admin links the documents, corrects a page, and ticks that the rules were looked at this season.
export async function saveRuleSources(fd: FormData) {
  const { supabase, userId } = await client();
  const now = { checked_by: userId, checked_at: new Date().toISOString() };
  const season = ruleSeason(todayBrussels());
  const { error } = await supabase.from("rule_source").upsert([
    ...Object.keys(BOOKS).map((book) => ({ key: `book_${book}`, document_id: uuidOrNull(fd, `book_${book}`), page: null, checked_season: null, ...now })),
    ...RULES.map((r) => ({ key: r.key, document_id: null, page: int(fd, `page_${r.key}`), checked_season: fd.get(`checked_${r.key}`) ? season : null, ...now })),
  ]);
  if (error) done("/rules?edit=1", errMsg(error) ?? "error");
  // The fixed dates: only the days that changed.
  for (const key of fd.getAll("date_key").map(String)) {
    const next = { month: int(fd, `month_${key}`), day: int(fd, `day_${key}`), days_before: int(fd, `before_${key}`, 0) };
    if (`${next.month}-${next.day}-${next.days_before}` === fd.get(`was_${key}`)) continue;
    const { error: dateError } = await supabase.from("federation_date").update(next).eq("key", key);
    if (dateError) done("/rules?edit=1", "missing");
  }
  done("/rules?edit=1", "saved");
}
