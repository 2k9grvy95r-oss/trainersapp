import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import { siteUrl } from "@/lib/site";

// Personal iCal feed (subscribe in Google, Apple or Outlook calendar). No login:
// the long secret token in the address is the key. Times are Belgian local time.

type Row = {
  uid: string;
  kind: string;
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  cancelled: boolean;
  path: string;
};

const KIND_LABEL: Record<string, string> = { training: "Training", interclub: "Interclub", tournament: "Tornooi", activity: "Club", playtime: "Speelmoment" };

const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Brussels",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const day = (d: string) => d.replace(/-/g, "");
const time = (t: string) => t.slice(0, 8).replace(/:/g, "").padEnd(6, "0");

// Lines longer than 75 octets are folded (RFC 5545).
function fold(line: string) {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = " " + rest.slice(cut);
  }
  out.push(rest);
  return out.join("\r\n");
}

function nextDay(d: string) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}

export async function GET(_req: Request, ctx: RouteContext<"/cal/[token]">) {
  const { token } = await ctx.params;
  const clean = token.replace(/\.ics$/, "");
  const { url, key } = supabaseEnv();
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("calendar_feed", { p_token: clean });
  if (error) return new Response("Error", { status: 500 });
  const rows = (data ?? []) as Row[];
  if (!rows.length && clean.length < 32) return new Response("Not found", { status: 404 });

  const base = await siteUrl();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tafeltennis App//NL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Tafeltennis App",
    "X-WR-TIMEZONE:Europe/Brussels",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
    ...VTIMEZONE,
  ];
  for (const r of rows) {
    const label = KIND_LABEL[r.kind] ?? r.kind;
    lines.push("BEGIN:VEVENT", `UID:${r.uid}@trainersapp`, `DTSTAMP:${stamp}`);
    if (r.start_time) {
      lines.push(`DTSTART;TZID=Europe/Brussels:${day(r.date)}T${time(r.start_time)}`);
      if (r.end_time) lines.push(`DTEND;TZID=Europe/Brussels:${day(r.date)}T${time(r.end_time)}`);
      else lines.push("DURATION:PT1H30M");
    } else {
      lines.push(`DTSTART;VALUE=DATE:${day(r.date)}`, `DTEND;VALUE=DATE:${day(nextDay(r.date))}`);
    }
    lines.push(`SUMMARY:${esc(`${r.cancelled ? "AFGELAST: " : ""}${label}: ${r.title}`)}`);
    if (r.location) lines.push(`LOCATION:${esc(r.location)}`);
    lines.push(`URL:${base}${r.path}`, `DESCRIPTION:${esc(`${base}${r.path}`)}`);
    if (r.cancelled) lines.push("STATUS:CANCELLED");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");

  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="trainersapp.ics"',
      "Cache-Control": "private, max-age=900",
    },
  });
}
