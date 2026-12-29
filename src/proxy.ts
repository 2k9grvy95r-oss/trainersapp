import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { normalizeSupabaseUrl } from "@/lib/env";
import { JOIN_COOKIE } from "@/lib/join";

const PUBLIC_PATHS = ["/login", "/auth", "/consent", "/cal/", "/api/error", "/api/notify", "/v/", "/t/", "/order/", "/signup/", "/teams/", "/camp/", "/photo/", "/api/link/"];

// Refreshes the Supabase session cookie on every request and sends
// visitors without a session to the login page.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = process.env.SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getClaims refreshes the session when needed and checks the token signature, locally
  // when the project uses signing keys (no extra round trip to Supabase on every page).
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  if (!data?.claims?.sub && !PUBLIC_PATHS.some((p) => path.startsWith(p))) {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = "";
    const redirect = NextResponse.redirect(login);
    // Invitation link: remember it, so the person lands back on it after logging in.
    const join = path.match(/^\/join\/([0-9a-f]{32,128})$/);
    if (join) redirect.cookies.set(JOIN_COOKIE, join[1], { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24, path: "/" });
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|3d/|_next/image|favicon.ico|manifest.webmanifest|sw\\.js|icon.*|.*\\.(?:png|jpg|svg|webp)$).*)",
      // Links on the screen are fetched in advance: only the empty frame of the page, no data.
      // That needs no login check (the page itself does one), so those 30 requests stay light.
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
