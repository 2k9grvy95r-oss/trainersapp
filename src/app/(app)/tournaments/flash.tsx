import { getTranslations } from "next-intl/server";

// Result of the last form: ?msg=<key> (from the "tournaments.msg" texts) or ?err=<text from the rules>.
export async function TournamentFlash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const t = await getTranslations("tournaments.msg");
  const err = one(sp.err);
  const msg = one(sp.msg);
  if (err) return <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>;
  if (msg && t.has(msg)) return <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t(msg)}</p>;
  return null;
}

// The tournament screens use the whole width of a laptop screen (the rest of the app stays narrow).
export const WIDE = "relative left-1/2 w-[min(90rem,calc(100vw-2rem))] -translate-x-1/2";
