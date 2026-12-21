import { createServerClient } from "@supabase/ssr";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseEnv } from "@/lib/env";
import { CONTEXT_COOKIE } from "@/lib/context";
import { hatKey } from "@/lib/hats";

// Supabase client for server components, server actions and route handlers.
// All data access runs as the logged-in user, so row level security applies.
// The chosen hat goes along as "x-profile": the database then shows only what belongs to
// that hat ("-" = the default one). "x-hats" says that this app works with hats, see the
// migration 20261222090000_hats.sql.
export async function createClient() {
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  const profile = hatKey(cookieStore.get(CONTEXT_COOKIE)?.value);
  return createServerClient(url, key, {
    global: { headers: { "x-profile": profile && /^[a-z_]+:[0-9a-f-]*:[0-9a-f-]*$/.test(profile) ? profile : "-", "x-hats": "1" } },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a server component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

// Once per request: the layout and the page share the same login check. The proxy has
// already refreshed the session, so the user comes from the verified token (getClaims checks
// its signature locally when the project uses signing keys: no extra call to Supabase Auth
// before every page). The session can still end between the proxy and the page (expired or
// signed out in another tab): then go to the login page instead of failing on a missing user.
export const requireUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  return { supabase, user: { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null } };
});

export type HeaderInfo = {
  full_name: string | null;
  email: string | null;
  last_context: string | null;
  notifications: number;
  chat: number;
  live: number;
};

// Name, last chosen profile and the badge counts of the top bar, in one call per request
// (layout, home page and profile choice share it).
export const getHeaderInfo = cache(async (): Promise<HeaderInfo | null> => {
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("header_info");
  return (data as HeaderInfo | null) ?? null;
});
