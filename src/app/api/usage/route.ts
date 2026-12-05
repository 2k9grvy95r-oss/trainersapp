import { createClient } from "@/lib/supabase/server";

// Batches of screen visits from UsageTracker. The database checks and stores them per day.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    if (Array.isArray(body) && body.length) {
      const supabase = await createClient();
      await supabase.rpc("log_screens", { p_views: body.slice(0, 100) });
    }
  } catch {
    // ignore: usage is best effort
  }
  return new Response(null, { status: 204 });
}
