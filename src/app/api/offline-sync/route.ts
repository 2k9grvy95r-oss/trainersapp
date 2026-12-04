import { createClient } from "@/lib/supabase/server";
import { applyEvaluate, EVALUATE_KINDS, type EvaluateKind } from "@/lib/evaluate";

// Forms from the evaluate page: sent directly, or later when they were saved offline.
// Body: { kind, entries: [[name, value], ...] }. Same rules as the server actions.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return Response.json({ ok: false, error: "login" }, { status: 401 });
  let body: { kind?: string; entries?: [string, string][] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  if (!body.kind || !(body.kind in EVALUATE_KINDS) || !Array.isArray(body.entries) || body.entries.length > 2000) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const form = new FormData();
  for (const [k, v] of body.entries) {
    if (typeof k === "string" && typeof v === "string") form.append(k, v.slice(0, 2000));
  }
  const { error } = await applyEvaluate(body.kind as EvaluateKind, supabase, data.user.id, form);
  if (error) return Response.json({ ok: false, error: error.code ?? "error" }, { status: error.code === "42501" ? 403 : 400 });
  return Response.json({ ok: true });
}
