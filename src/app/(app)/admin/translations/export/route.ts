import { createClient } from "@/lib/supabase/server";
import { writeXlsx } from "@/lib/xlsx";
import { brusselsToday } from "@/lib/live";

type Row = { desc_id: string; lang: string; text: string | null };

// Excel file with all texts: one row per reference (desc_id), one column per language.
// ?missing=1 keeps only references where a language has no text yet.
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) return new Response("Not found", { status: 404 });

  const { data: langs } = await supabase.from("language").select("code").order("sort");
  const codes = ((langs ?? []) as { code: string }[]).map((l) => l.code);

  const texts = new Map<string, Map<string, string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("translation").select("desc_id, lang, text")
      .order("desc_id").order("lang").range(from, from + 999);
    if (error) return new Response("Error", { status: 500 });
    for (const r of (data ?? []) as Row[]) {
      if (!texts.has(r.desc_id)) texts.set(r.desc_id, new Map());
      texts.get(r.desc_id)!.set(r.lang, r.text ?? "");
    }
    if ((data ?? []).length < 1000) break;
  }

  const missingOnly = new URL(request.url).searchParams.get("missing") === "1";
  const rows = [["desc_id", ...codes]];
  for (const [id, byLang] of [...texts].sort(([a], [b]) => a.localeCompare(b))) {
    const row = [id, ...codes.map((c) => byLang.get(c) ?? "")];
    if (missingOnly && row.slice(1).every(Boolean)) continue;
    rows.push(row);
  }
  const file = writeXlsx(rows, [34, ...codes.map(() => 60)], "Vertalingen");
  const day = brusselsToday();
  return new Response(file as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="vertalingen-${day}${missingOnly ? "-ontbrekend" : ""}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
