import { headers } from "next/headers";

// Hub screens show tiles; each tile opens one part of the screen via ?tab=<name>.
// After a form on such a part, the action sends the user back to the plain path
// with ?msg=…; then the part they came from (the referring page's ?tab) stays open.
export async function pickTab(
  sp: Record<string, string | string[] | undefined>,
  path: string,
  allowed: readonly string[],
): Promise<string | null> {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab = one(sp.tab);
  if (tab && allowed.includes(tab)) return tab;
  if (one(sp.msg) || one(sp.q) !== undefined) {
    const ref = (await headers()).get("referer");
    if (ref) {
      try {
        const u = new URL(ref);
        const rt = u.searchParams.get("tab");
        if (u.pathname === path && rt && allowed.includes(rt)) return rt;
      } catch {
        // not a valid URL: ignore
      }
    }
  }
  return null;
}
