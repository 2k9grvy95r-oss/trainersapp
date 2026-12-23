"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";
import * as e from "@/lib/tournament/engine.ts";
import { runAction } from "@/lib/tournament/server.ts";
import { getTabtTournament } from "@/lib/tournament/tabt.ts";
import { brusselsIso } from "@/lib/tournament/times.ts";
import { refreshRankings } from "@/lib/tournament/season-server.ts";

// Tournament program, Beheer. Every form posts an `op` with its fields; the rules are in
// src/lib/tournament/engine.ts and the database checks who may run the tournament.
// The result comes back as ?msg=saved or ?err=<text> on the page (and tab) the form was sent from.

function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function num(fd: FormData, name: string) {
  const v = str(fd, name);
  return v === "" ? null : Number(v);
}

function done(path: string, result: { msg?: string; err?: string }): never {
  revalidatePath(path.split("?")[0]);
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${result.err ? `err=${encodeURIComponent(result.err.slice(0, 200))}` : `msg=${result.msg ?? "saved"}`}`);
}

function safeBack(fd: FormData, fallback: string) {
  const back = str(fd, "back");
  return back.startsWith("/tournaments") ? back : fallback;
}

const message = (err: unknown) => (err instanceof Error ? err.message : "Er ging iets mis");

export async function createTournament(fd: FormData) {
  const { supabase } = await requireUser();
  // "club:<id>", "province:<id>", "wing:<id>" or "federation:<id>"
  const [orgType, orgId] = str(fd, "org").split(":");
  const tabtId = num(fd, "tabt_id");
  let id: string | null = null;
  let err: string | null = null;
  try {
    if (!orgId) throw new Error("Kies wie het tornooi organiseert");
    if (tabtId) {
      const t = await getTabtTournament(tabtId);
      const { data, error } = await supabase.rpc("tournament_create_for", {
        p_type: orgType, p_org: orgId, p_name: t.name,
        p_fields: { tabt_id: t.tabt_id, season: t.season, date_from: t.date_from, date_to: t.date_to, venue: t.venue },
      });
      if (error) throw new Error(error.code === "23505" ? "Dit tornooi bestaat al bij deze organisator" : error.message);
      id = data as string;
      await runAction(supabase, id, (tx) => e.importTabt(tx, t));
    } else {
      const name = str(fd, "name");
      if (!name) throw new Error("Geef een naam of kies een tornooi van VTTL");
      const { data, error } = await supabase.rpc("tournament_create_for", {
        p_type: orgType, p_org: orgId, p_name: name, p_fields: { date_from: str(fd, "date_from") || null, venue: str(fd, "venue") || null },
      });
      if (error) throw new Error(error.message);
      id = data as string;
    }
  } catch (x) {
    err = message(x);
  }
  if (err || !id) done("/tournaments", { err: err ?? "Er ging iets mis" });
  revalidatePath("/tournaments");
  redirect(`/tournaments/${id}?msg=created`);
}

const helpersTab = (id: string) => `/tournaments/${id}?tab=helpers`;

/** A link for someone who only enters results, for this tournament and until a date. */
export async function addHelper(fd: FormData) {
  const { supabase } = await requireUser();
  const id = str(fd, "tournament_id");
  const name = str(fd, "name").slice(0, 80);
  const until = str(fd, "valid_until");
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(until)) done(helpersTab(id), { err: "Vul een naam en een datum in" });
  const { error } = await supabase.from("tournament_helper").insert({ tournament_id: id, name, valid_until: until });
  done(helpersTab(id), error ? { err: error.message } : { msg: "helperAdded" });
}

export async function removeHelper(fd: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("tournament_helper").delete().eq("id", str(fd, "helper_id"));
  done(helpersTab(str(fd, "tournament_id")), error ? { err: error.message } : { msg: "helperRemoved" });
}

export async function deleteTournament(fd: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("tournament_delete", { p_tournament: str(fd, "tournament_id") });
  done("/tournaments", error ? { err: error.message } : { msg: "deleted" });
}

/** Everything inside one tournament. */
export async function tournamentAction(fd: FormData) {
  const { supabase } = await requireUser();
  const id = str(fd, "tournament_id");
  const back = safeBack(fd, `/tournaments/${id}`);
  const op = str(fd, "op");
  const seriesId = str(fd, "series_id");
  let result: { msg?: string; err?: string } = { msg: "saved" };
  try {
    // VTTL first (outside the retry loop): it is slow and does not change between attempts.
    const tabt = op === "reimport" ? await getTabtTournament(num(fd, "tabt_id") ?? 0) : null;
    await runAction(supabase, id, (tx) => {
      switch (op) {
        case "settings":
          e.updateTournament(tx, {
            name: str(fd, "name"), venue: str(fd, "venue"),
            tables: num(fd, "tables") ?? tx.s.tournament.tables,
            rest_minutes: num(fd, "rest_minutes") ?? 0,
            auto_tables: fd.get("auto_tables") === "on",
            third_place: fd.get("third_place") === "on",
            notify_players: fd.get("notify_players") === "on",
            officials: str(fd, "officials"),
            print_per_page: num(fd, "print_per_page") ?? 4,
            print_order: str(fd, "print_order") === "reeks" ? "reeks" : "tafel",
          });
          return;
        case "reimport":
          e.importTabt(tx, tabt!);
          return;
        case "startTimes":
          result = { msg: e.setStartTimes(tx, str(fd, "times")).left ? "timesPartly" : "timesSet" };
          return;
        case "addSeries":
          e.addSeries(tx, { name: str(fd, "name"), gender: str(fd, "gender") });
          return;
        case "deleteSeries":
          e.deleteSeries(tx, seriesId);
          return;
        case "series": {
          const start = str(fd, "start_time");
          e.updateSeries(tx, seriesId, {
            name: str(fd, "name"),
            start_time: start ? brusselsIso(start) : null,
            table_from: num(fd, "table_from"), table_to: num(fd, "table_to"),
            format: str(fd, "format"), group_size: num(fd, "group_size"), qualifiers: num(fd, "qualifiers"),
            best_of: num(fd, "best_of"), umpire_mode: str(fd, "umpire_mode"),
            ...(fd.has("category") && { category: str(fd, "category"), handicap: str(fd, "handicap") === "on",
              rankings: e.RANKING_LETTERS.filter((l) => fd.getAll("rankings").includes(l)) }),
            ...(fd.has("doubles_asked") && { doubles: str(fd, "doubles") === "on" }),
          });
          return;
        }
        case "publish":
          e.updateSeries(tx, seriesId, { published: str(fd, "published") === "1" });
          return;
        case "addPlayer":
          e.addPlayer(tx, seriesId, {
            last_name: str(fd, "last_name"), first_name: str(fd, "first_name"), ranking: str(fd, "ranking"),
            member_id: str(fd, "member_id"), club_name: str(fd, "club_name"),
          }, {
            last_name: str(fd, "last_name2"), first_name: str(fd, "first_name2"), ranking: str(fd, "ranking2"),
            member_id: str(fd, "member_id2"), club_name: str(fd, "club_name2"),
          });
          return;
        case "makePair":
          e.makePair(tx, str(fd, "entry_id"), str(fd, "other_id"));
          return;
        case "splitPair":
          e.splitPair(tx, str(fd, "entry_id"));
          return;
        case "removePlayer":
          e.removePlayer(tx, str(fd, "entry_id"));
          return;
        case "absent":
          e.setAbsent(tx, str(fd, "entry_id"), str(fd, "absent") === "1");
          return;
        case "draw":
          e.drawSeries(tx, seriesId);
          return;
        case "undoDraw":
          e.undoDraw(tx, seriesId);
          return;
        case "move": {
          const target = str(fd, "target");
          if (!target) throw new e.TournamentError("Kies waar de speler naartoe moet");
          const [kind, targetId] = target.split(":");
          e.movePlayer(tx, seriesId, kind === "g" ? { playerId: str(fd, "entry_id"), toGroupId: targetId } : { playerId: str(fd, "entry_id"), withPlayerId: targetId });
          return;
        }
        case "groupTables":
          e.assignGroupTables(tx, seriesId, num(fd, "from"));
          return;
        case "groupTable":
          e.setGroupTable(tx, str(fd, "group_id"), num(fd, "table"));
          return;
        case "clearGroupTables":
          e.clearGroupTables(tx, seriesId);
          return;
        case "close": {
          // Reasons per forfeit (wo_<match id>) and per absent player (ab_<entry id>).
          const reasons = { matches: {} as Record<string, string>, players: {} as Record<string, string> };
          for (const [k, v] of fd.entries()) {
            if (k.startsWith("wo_")) reasons.matches[k.slice(3)] = String(v).trim();
            if (k.startsWith("ab_")) reasons.players[k.slice(3)] = String(v).trim();
          }
          e.closeSeries(tx, seriesId, reasons);
          return;
        }
        case "reopen":
          e.reopenSeries(tx, seriesId);
          return;
        case "photo":
          e.setPhoto(tx, seriesId, str(fd, "path") || null);
          return;
        default:
          throw new e.TournamentError("Onbekende actie");
      }
    });
  } catch (x) {
    result = { err: message(x) };
  }
  if (!result.err && (op === "close" || op === "reopen")) await refreshRankings(supabase, { tournament: id });
  done(back, result);
}
