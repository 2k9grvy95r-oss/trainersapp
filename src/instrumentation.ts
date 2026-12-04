import type { Instrumentation } from "next";

// Server errors (pages, server actions, routes) go to the app_error table; admins get a
// notification for each new error. Only the message and the path are kept.
export const onRequestError: Instrumentation.onRequestError = async (err, request) => {
  try {
    const { normalizeSupabaseUrl } = await import("@/lib/env");
    const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
    const key = process.env.SUPABASE_ANON_KEY?.trim();
    if (!url || !key) return;
    const e = err as { message?: string; digest?: string };
    // Redirects and "not found" are thrown on purpose by Next.js; they are not errors.
    if (e.digest?.startsWith("NEXT_REDIRECT") || e.digest?.startsWith("NEXT_HTTP_ERROR_FALLBACK")) return;
    await fetch(`${url}/rest/v1/rpc/log_app_error`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_source: "server",
        p_message: String(e.message ?? err).slice(0, 500),
        p_path: request.path,
        p_digest: e.digest ?? null,
      }),
    });
  } catch {
    // Reporting must never break the app.
  }
};
