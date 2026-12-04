"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { clearMessageCache } from "@/i18n/messages";
import { checkText } from "@/lib/translations";
import { readXlsx } from "@/lib/xlsx";

type Current = { desc_id: string; lang: string; text: string | null; default_text: string | null };
type Change = { desc_id: string; lang: string; text: string };
type Problem = { id: string; lang: string; error: "syntax" | "names"; names: string[] };

function back(from: string, params: Record<string, string>): never {
  const url = new URL(from || "/admin/translations", "http://x");
  if (url.pathname !== "/admin/translations") url.pathname = "/admin/translations";
  for (const k of ["msg", "n", "bad"]) url.searchParams.delete(k);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  revalidatePath("/", "layout");
  redirect(`${url.pathname}${url.search}`);
}

// Current texts of these references, in batches (PostgREST returns at most 1000 rows).
async function current(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  const map = new Map<string, Current>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from("translation").select("desc_id, lang, text, default_text").in("desc_id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const row of (data ?? []) as Current[]) map.set(`${row.desc_id}|${row.lang}`, row);
  }
  return map;
}

// Keep only real changes with valid placeholders; empty = back to the standard text.
function check(changes: Change[], now: Map<string, Current>, standardNl: Map<string, string | null>) {
  const ok: Change[] = [];
  const problems: Problem[] = [];
  for (const c of changes) {
    const row = now.get(`${c.desc_id}|${c.lang}`);
    if (!row && !standardNl.has(c.desc_id)) continue;
    if ((row?.text ?? "") === c.text) continue;
    if (c.text !== "") {
      const problem = checkText(c.text, row?.default_text ?? standardNl.get(c.desc_id) ?? null);
      if (problem) {
        problems.push({ id: c.desc_id, lang: c.lang, ...problem });
        continue;
      }
    }
    ok.push(c);
  }
  return { ok, problems };
}

async function save(supabase: Awaited<ReturnType<typeof createClient>>, rows: Change[]) {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await supabase.rpc("admin_save_translations", { p_rows: rows.slice(i, i + 500) });
    if (error) throw error;
    saved += Number(data ?? 0);
  }
  clearMessageCache();
  return saved;
}

const problemParam = (problems: Problem[]): Record<string, string> =>
  problems.length ? { bad: JSON.stringify(problems.slice(0, 15)) } : {};

export async function saveTranslation(formData: FormData) {
  const supabase = await createClient();
  const id = String(formData.get("desc_id") ?? "");
  const from = String(formData.get("from") ?? "");
  const reset = formData.get("reset") === "1";
  const changes: Change[] = [];
  for (const [k, v] of formData.entries()) {
    if (k.startsWith("text_")) changes.push({ desc_id: id, lang: k.slice(5), text: reset ? "" : String(v).trim() });
  }
  let result: Record<string, string>;
  try {
    const now = await current(supabase, [id]);
    const { ok, problems } = check(changes, now, new Map([[id, now.get(`${id}|nl`)?.default_text ?? null]]));
    await save(supabase, ok);
    result = { msg: problems.length ? "rejected" : "saved", ...problemParam(problems) };
  } catch {
    result = { msg: "error" };
  }
  back(from, result);
}

// Excel upload: first row = header ("desc_id", then language codes), one row per reference.
export async function importTranslations(formData: FormData) {
  const supabase = await createClient();
  const file = formData.get("file");
  let rows: string[][];
  try {
    if (!(file instanceof File) || file.size === 0 || file.size > 20_000_000) throw new Error("no file");
    rows = readXlsx(new Uint8Array(await file.arrayBuffer()));
  } catch {
    back("", { msg: "badFile" });
  }
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const { data: langs } = await supabase.from("language").select("code");
  const codes = new Set(((langs ?? []) as { code: string }[]).map((l) => l.code));
  const columns = header.map((h, i) => ({ i, lang: h })).filter((c) => c.i > 0 && codes.has(c.lang));
  if (!header[0]?.startsWith("desc") || !columns.length) back("", { msg: "badFile" });

  const changes: Change[] = [];
  for (const row of rows.slice(1)) {
    const id = (row[0] ?? "").trim();
    if (!id) continue;
    for (const c of columns) {
      const text = (row[c.i] ?? "").trim();
      if (text) changes.push({ desc_id: id, lang: c.lang, text }); // empty cells are skipped
    }
  }
  let result: Record<string, string>;
  try {
    const ids = [...new Set(changes.map((c) => c.desc_id))];
    const now = await current(supabase, ids);
    const standardNl = new Map<string, string | null>();
    for (const row of now.values()) if (row.lang === "nl" || !standardNl.has(row.desc_id)) standardNl.set(row.desc_id, row.default_text);
    const { ok, problems } = check(changes, now, standardNl);
    const saved = await save(supabase, ok);
    result = { msg: problems.length ? "rejected" : "imported", n: String(saved), ...problemParam(problems) };
  } catch {
    result = { msg: "error" };
  }
  back("", result);
}
