// Reads tournaments and their registrations from the VTTL webservice (TabT API, SOAP).
// Server only (the webservice does not allow calls from a browser). Docs: https://api.frenoy.net
import { XMLParser } from "fast-xml-parser";
import type { TabtTournament } from "./engine.ts";

export const VTTL_URL = "https://api.vttl.be/index.php?s=vttl";

type Xml = Record<string, unknown> & { [k: string]: Xml | Xml[] | string | undefined };

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: true, parseTagValue: false });
const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const esc = (s: string | number) => String(s).replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
const text = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));

async function call(operation: string, body: string): Promise<Xml | undefined> {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://api.frenoy.net/TabTAPI">
<soap:Body><t:${operation}>${body}</t:${operation}></soap:Body></soap:Envelope>`;
  const res = await fetch(VTTL_URL, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: operation },
    body: xml,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const doc = parser.parse(await res.text()) as Xml;
  const envelope = doc.Envelope as Xml | undefined;
  const bodyEl = (envelope?.Body ?? {}) as Xml;
  const fault = bodyEl.Fault as Xml | undefined;
  if (fault) throw new Error(`VTTL: ${text(fault.faultstring) || "onbekende fout"}`);
  if (!res.ok) throw new Error(`VTTL antwoordde met status ${res.status}`);
  return bodyEl[`${operation}Response`] as Xml | undefined;
}

/** VTTL season number from a date: 2026-2027 is season 27, starting in July. */
export function seasonFor(date: string) {
  const d = new Date(date);
  const y = d.getFullYear();
  return d.getMonth() >= 6 ? y - 1999 : y - 2000;
}

/** Gender of a series from its name: Dames/Meisjes = D, otherwise H. */
export function genderFor(name: string) {
  return /\b(dames|meisjes|vrouwen|dame|girls?|women)\b/i.test(name) ? "D" : "H";
}

function tournamentFrom(t: Xml): TabtTournament {
  const venue = t.Venue as Xml | undefined;
  const from = text(t.DateFrom);
  return {
    tabt_id: Number(t.UniqueIndex),
    name: text(t.Name),
    date_from: from || null,
    date_to: text(t.DateTo) || from || null,
    venue: venue ? [text(venue.Name), text(venue.Town)].filter(Boolean).join(", ") || null : null,
    season: from ? seasonFor(from) : null,
    series: list(t.SerieEntries as Xml | Xml[] | undefined).map((s) => ({
      tabt_id: Number(s.UniqueIndex),
      name: text(s.Name),
      gender: genderFor(text(s.Name)),
      players: list(s.RegistrationEntries as Xml | Xml[] | undefined).map((r) => {
        const m = (r.Member ?? {}) as Xml;
        const c = (r.Club ?? {}) as Xml;
        return {
          member_id: text(m.UniqueIndex),
          first_name: text(m.FirstName),
          last_name: text(m.LastName),
          ranking: text(m.Ranking) || "NG",
          club_code: text(c.UniqueIndex),
          club_name: text(c.Name),
        };
      }),
    })),
  };
}

export type TabtListItem = { tabt_id: number; name: string; date_from: string | null; venue: string | null; series_count: number };

// The list changes a few times a week and VTTL needs half a second or more: keep it 10 minutes.
const LIST_TTL_MS = 10 * 60_000;
let kept: { at: number; items: TabtListItem[] } | null = null;

/** All tournaments of the current season (without registrations). */
export async function listTabtTournaments(): Promise<TabtListItem[]> {
  if (kept && Date.now() - kept.at < LIST_TTL_MS) return kept.items;
  const items = await fetchTabtTournaments();
  if (items.length) kept = { at: Date.now(), items };
  return items;
}

async function fetchTabtTournaments(): Promise<TabtListItem[]> {
  const res = await call("GetTournaments", "");
  return list(res?.TournamentEntries as Xml | Xml[] | undefined).map(tournamentFrom)
    .map(({ tabt_id, name, date_from, venue, series }) => ({ tabt_id, name, date_from, venue, series_count: series.length }));
}

/** One tournament with its series and registered players. */
export async function getTabtTournament(tabtId: number): Promise<TabtTournament> {
  const res = await call("GetTournaments",
    `<t:TournamentUniqueIndex>${esc(Number(tabtId))}</t:TournamentUniqueIndex><t:WithRegistrations>true</t:WithRegistrations>`);
  const t = list(res?.TournamentEntries as Xml | Xml[] | undefined)[0];
  if (!t) throw new Error(`Tornooi ${tabtId} niet gevonden bij VTTL`);
  return tournamentFrom(t);
}
