import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Sign-in links land here.
// - token_hash + type: works in any browser (also when the mail app opens the link
//   in another browser than the one that asked for it). Needs the Supabase email
//   template to link to /auth/callback?token_hash={{ .TokenHash }}&type=email.
// - code: the default PKCE link; only works in the browser that requested it.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = (params.get("type") ?? "email") as EmailOtpType;
  const target = request.nextUrl.clone();
  target.search = "";

  const supabase = await createClient();
  let error: string | null = params.get("error_description") ?? params.get("error");
  if (!error && tokenHash) {
    const { error: e } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    error = e?.message ?? null;
  } else if (!error && code) {
    const { error: e } = await supabase.auth.exchangeCodeForSession(code);
    error = e?.message ?? null;
  } else if (!error) {
    error = "missing_code";
  }

  if (!error) {
    target.pathname = "/";
    return NextResponse.redirect(target);
  }
  console.error("auth callback failed:", error);
  target.pathname = "/login";
  target.searchParams.set("error", "link");
  return NextResponse.redirect(target);
}
