import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// GDPR: everyone can download their own usage data (logins and opened screens).
export async function GET() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "login" }, { status: 401 });
  const { data, error } = await supabase.rpc("usage_export");
  if (error) return NextResponse.json({ error: "failed" }, { status: 500 });
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="Gebruik_tafeltennis_app.json"',
      "Cache-Control": "no-store",
    },
  });
}
