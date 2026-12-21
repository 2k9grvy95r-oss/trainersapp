// Offline play for the tournament screens (browser only).
// The laptop keeps the last tournament it got from the server and a queue of what was done on it
// (results, matches to a table, ...). What you see = the saved tournament with the queue replayed on it,
// so the standings and the knockout follow at once, also without internet.
// When there is a connection the queue is sent: each action runs again on the newest tournament and is
// saved with public.tournament_apply. A result that someone else entered differently in the meantime
// comes back as a conflict, and the person chooses which one is right.
import type { SupabaseClient } from "@supabase/supabase-js";
import * as e from "./engine.ts";

export type Op =
  | { id: string; kind: "result"; match_id: string; version: number; sets?: [number, number][]; walkover?: 1 | 2; wo_reason?: string | null; overwrite?: boolean }
  | { id: string; kind: "call"; match_id: string; table: number }
  | { id: string; kind: "uncall"; match_id: string }
  | { id: string; kind: "fill" }
  | { id: string; kind: "umpire"; match_id: string; entry_id?: string; name?: string; auto?: boolean };

export type Conflict = { op: Extract<Op, { kind: "result" }>; saved: e.MatchView };
export type Stored = { state: e.State; queue: Op[]; conflicts: Conflict[]; errors: string[]; synced_at: number | null };

/** How this screen reaches the tournament: as one who runs it, or as a helper with a link. */
export type Access = { id: string; helper?: string };
const key = (id: string) => `tournament:${id}`;

export function load(id: string): Stored | null {
  try {
    const raw = localStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}
export function save(id: string, s: Stored) {
  try {
    localStorage.setItem(key(id), JSON.stringify(s));
  } catch {
    // storage full: the queue stays in memory for this page
  }
}

const clone = <T>(x: T): T => structuredClone(x);

/** Run one action on a tournament. Fills free tables afterwards when the tournament does that automatically. */
export function runOp(tx: e.Tx, op: Op) {
  switch (op.kind) {
    case "result":
      e.recordResult(tx, op.match_id, { sets: op.sets, walkover: op.walkover, wo_reason: op.wo_reason, overwrite: op.overwrite }, op.version);
      break;
    case "call":
      e.callMatch(tx, op.match_id, op.table);
      break;
    case "uncall":
      e.uncallMatch(tx, op.match_id);
      break;
    case "fill":
      e.fillTables(tx);
      return;
    case "umpire":
      e.setUmpire(tx, op.match_id, op);
      return;
  }
  if (tx.s.tournament.auto_tables && op.kind !== "call") e.fillTables(tx);
}

/** What the screen shows: the saved tournament with the waiting actions done on it. */
export function view(stored: Stored): e.State {
  const s = clone(stored.state);
  for (const op of stored.queue) {
    try {
      runOp(new e.Tx(s), op);
    } catch {
      // shown again after sending (as an error or a conflict)
    }
  }
  return s;
}

export async function fetchState(supabase: SupabaseClient, access: Access): Promise<e.State> {
  const { data, error } = access.helper
    ? await supabase.rpc("tournament_helper_state", { p_token: access.helper })
    : await supabase.rpc("tournament_state", { p_tournament: access.id });
  if (error) throw error;
  return data as e.State;
}

/**
 * Send the waiting actions. All of them run on the newest tournament and are saved in one go;
 * if someone else saved in between, everything runs again on the newer tournament.
 * Returns the new stored value (queue empty, new conflicts and errors added).
 */
export async function flush(supabase: SupabaseClient, access: Access, stored: Stored, device: string): Promise<Stored> {
  const queue = stored.queue;
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await fetchState(supabase, access);
    if (!queue.length) return { ...stored, state, synced_at: Date.now() };
    const tx = new e.Tx(state);
    const conflicts: Conflict[] = [];
    const errors: string[] = [];
    for (const op of queue) {
      // Each action on its own: one that fails does not stop the others.
      const before = clone(tx.s);
      const changes = new Map(tx.changes);
      const logs = [...tx.logs];
      try {
        runOp(tx, op);
      } catch (err) {
        tx.s = before;
        tx.changes = changes;
        tx.logs = logs;
        if (err instanceof e.TournamentError && err.status === 409 && op.kind === "result" && err.data?.conflict) {
          conflicts.push({ op, saved: err.data.conflict as e.MatchView });
        } else {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
    // tx.s was replaced after a failed action: the changes still point at the old rows, so take them again.
    const list = tx.list().map((c) => {
      if (c.op === "delete") return c;
      const table = { tournament: [tx.s.tournament], tournament_series: tx.s.series, tournament_entry: tx.s.entries, tournament_group: tx.s.groups,
        tournament_group_entry: tx.s.group_entries, tournament_match: tx.s.matches }[c.t] as { id: string }[];
      return { ...c, row: (table.find((r) => r.id === c.row.id) ?? c.row) as Record<string, unknown> };
    });
    if (list.length) {
      const what = tx.logs.join("; ").slice(0, 500) || null;
      const { error } = access.helper
        ? await supabase.rpc("tournament_helper_apply", { p_token: access.helper, p_revision: state.tournament.revision, p_changes: list, p_what: what })
        : await supabase.rpc("tournament_apply", { p_tournament: access.id, p_revision: state.tournament.revision, p_changes: list, p_what: what, p_device: device });
      if (error) {
        if (error.code === "40001") continue;
        throw error;
      }
    }
    const fresh = list.length ? await fetchState(supabase, access) : state;
    return { state: fresh, queue: [], conflicts: [...stored.conflicts, ...conflicts], errors: [...stored.errors, ...errors].slice(-5), synced_at: Date.now() };
  }
  throw new Error("Het tornooi verandert te snel; probeer opnieuw");
}
