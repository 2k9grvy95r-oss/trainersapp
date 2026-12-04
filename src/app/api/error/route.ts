import { createClient } from "@/lib/supabase/server";

// Errors from the browser (see ErrorReporter and the error pages).
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { message?: unknown; path?: unknown; digest?: unknown };
    const supabase = await createClient();
    await supabase.rpc("log_app_error", {
      p_source: "client",
      p_message: String(body.message ?? "").slice(0, 500),
      p_path: typeof body.path === "string" ? body.path.slice(0, 200) : null,
      p_digest: typeof body.digest === "string" ? body.digest.slice(0, 100) : null,
    });
  } catch {
    // ignore
  }
  return new Response(null, { status: 204 });
}
