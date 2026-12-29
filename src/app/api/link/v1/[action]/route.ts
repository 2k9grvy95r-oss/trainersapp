import { createClient } from "@supabase/supabase-js";
import { parseBankCsv } from "@/lib/bank-csv";
import { supabaseEnv } from "@/lib/env";

// The link with a club's own Nextcloud (supabase/migrations/20261229130000_club_link.sql). No login:
// the key of the club is the login, sent as "Authorization: Bearer <key>". These addresses, their
// input and their answers are a promise to the Nextcloud app: only add to them, never change them.
//
//   describe  {}                                     -> { interface, club, parts: [{ part, label, count, fields, parent?, key?, readonly?, nodelete?, keep? }] }
//   pull      { part, cursor?, limit? }              -> { records, cursor, more } | { reset: true }
//   push      { part, id, base, fields, deleted? }   -> { status: ok | stale | rejected, version, changed_at, deleted, data }
//   lead      { part, url | null }                   -> { led }  (this part is kept only in Nextcloud, at this address; null = no longer)
//   bank      { csv }                                -> { new, matched }  (the CSV export of a bank)
//
// Errors: { error: key | unknown_part | bad_request | bad_csv | part_broken | unavailable }

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = (status: number, error: string) => Response.json({ error }, { status });

type Body = { part?: unknown; cursor?: unknown; limit?: unknown; id?: unknown; base?: unknown; fields?: unknown; deleted?: unknown; url?: unknown; csv?: unknown };

function call(action: string, key: string, b: Body): [string, Record<string, unknown>] | "bad_csv" | null {
  if (action === "describe") return ["link_v1_describe", { p_key: key }];
  if (action === "bank") {
    if (typeof b.csv !== "string" || b.csv.length > 2_000_000) return null;
    const { lines, error } = parseBankCsv(b.csv);
    return error || !lines.length ? "bad_csv" : ["link_v1_bank", { p_key: key, p_lines: lines }];
  }
  if (typeof b.part !== "string") return null;
  if (action === "pull") {
    return ["link_v1_pull", { p_key: key, p_part: b.part, p_cursor: typeof b.cursor === "string" ? b.cursor : null, p_limit: Number.isInteger(b.limit) ? b.limit : 200 }];
  }
  if (action === "push") {
    if (typeof b.id !== "string" || !UUID.test(b.id)) return null;
    if (b.base != null && !Number.isInteger(b.base)) return null;
    if (b.fields != null && (typeof b.fields !== "object" || Array.isArray(b.fields))) return null;
    return ["link_v1_push", { p_key: key, p_part: b.part, p_id: b.id, p_base: b.base ?? null, p_fields: b.fields ?? {}, p_deleted: b.deleted === true }];
  }
  if (action === "lead") {
    if (b.url !== null && !(typeof b.url === "string" && /^https?:\/\/\S+$/.test(b.url))) return null;
    return ["link_v1_lead", { p_key: key, p_part: b.part, p_url: b.url }];
  }
  return null;
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const key = request.headers.get("authorization")?.match(/^Bearer (ttk_[0-9a-f]{64})$/)?.[1];
  if (!key) return fail(401, "key");
  let body: Body = {};
  try {
    body = ((await request.json()) as Body | null) ?? {};
  } catch {
    return fail(400, "bad_request");
  }
  const target = call(action, key, body);
  if (!target) return fail(400, "bad_request");
  if (target === "bad_csv") return fail(400, "bad_csv");

  const env = supabaseEnv();
  const db = createClient(env.url, env.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc(target[0], target[1]);
  if (!error) return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  const code = error.code ?? "";
  if (code === "28000") return fail(401, "key");
  if (code === "P0002") return fail(404, "unknown_part");
  if (/^22/.test(code) || code === "54000") return fail(400, "bad_request");
  // 42 = the database no longer fits the functions of the link (a renamed column, say): the
  // Nextcloud pauses this part until it is repaired. Everything else is worth another try later.
  if (/^42/.test(code) || code === "PGRST202") {
    console.error("club link broken", target[0], body.part, code, error.message);
    return fail(500, "part_broken");
  }
  return fail(503, "unavailable");
}
