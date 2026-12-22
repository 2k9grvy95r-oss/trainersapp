import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import { calendarResponse, type CalendarRow } from "@/lib/ical";

// iCal feed with the matches of one interclub team, for players, family and supporters. No names of players.
export async function GET(_req: Request, ctx: RouteContext<"/cal/team/[token]">) {
  const { token } = await ctx.params;
  const { url, key } = supabaseEnv();
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("team_calendar", { p_token: token.replace(/\.ics$/, "") });
  if (error) return new Response("Error", { status: 500 });
  const rows = (data ?? []) as (CalendarRow & { calendar: string })[];
  return calendarResponse(rows, rows[0]?.calendar ?? "Interclub", false);
}
