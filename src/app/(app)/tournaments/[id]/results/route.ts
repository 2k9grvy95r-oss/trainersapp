import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadState } from "@/lib/tournament/server.ts";
import { resultsCsv } from "@/lib/tournament/engine.ts";

// The results as CSV, as "Results (CSV)" on tornooien.vttl.be. The database checks who may see the tournament.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "login" }, { status: 401 });
  const state = await loadState(supabase, id);
  if (!state) return NextResponse.json({ error: "not found" }, { status: 404 });
  const safe = state.tournament.name.normalize("NFD").replace(/[^\w-]+/g, "_").replace(/_+/g, "_");
  return new NextResponse(resultsCsv(state), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safe}_VTTL.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
