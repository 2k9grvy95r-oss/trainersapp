"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { recordResult, Tx, type State } from "@/lib/tournament/engine.ts";

// The umpire of a match enters its result. The rules run on the newest tournament, the database checks
// that this user umpires the match and changes no other result.
export async function saveUmpireResult(fd: FormData) {
  const match = String(fd.get("match_id") ?? "");
  const path = `/umpire/${match}`;
  const { supabase } = await requireUser();
  const num = (name: string) => String(fd.get(name) ?? "").trim();
  const sets: [number, number][] = [];
  for (let i = 0; i < 7; i++) {
    const a = num(`a${i}`), b = num(`b${i}`);
    if (a !== "" || b !== "") sets.push([Number(a), Number(b)]);
  }
  let err: string | null = null;
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await supabase.rpc("tournament_umpire_state", { p_match: match });
    if (error || !data) redirect(path);
    const state = data as State;
    const tx = new Tx(state);
    try {
      recordResult(tx, match, { sets });
    } catch (x) {
      err = x instanceof Error ? x.message : String(x);
      break;
    }
    const saved = await supabase.rpc("tournament_umpire_apply", {
      p_match: match, p_revision: state.tournament.revision, p_changes: tx.list(), p_what: tx.logs.join("; ").slice(0, 500) || null,
    });
    if (!saved.error) break;
    if (saved.error.code !== "40001" || attempt >= 4) {
      err = saved.error.message;
      break;
    }
  }
  if (err) {
    const keep = sets.map(([a, b]) => `${a}-${b}`).join(",");
    redirect(`${path}?err=${encodeURIComponent(err.slice(0, 200))}&sets=${encodeURIComponent(keep)}`);
  }
  redirect(`${path}?done=1`);
}
