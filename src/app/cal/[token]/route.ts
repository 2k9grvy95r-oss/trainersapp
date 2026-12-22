import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import { calendarResponse, type CalendarRow } from "@/lib/ical";

// Personal iCal feed. No login: the long secret token in the address is the key.
export async function GET(_req: Request, ctx: RouteContext<"/cal/[token]">) {
  const { token } = await ctx.params;
  const clean = token.replace(/\.ics$/, "");
  const { url, key } = supabaseEnv();
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("calendar_feed", { p_token: clean });
  if (error) return new Response("Error", { status: 500 });
  const rows = (data ?? []) as CalendarRow[];
  if (!rows.length && clean.length < 32) return new Response("Not found", { status: 404 });
  return calendarResponse(rows, "Tafeltennis App", true);
}
