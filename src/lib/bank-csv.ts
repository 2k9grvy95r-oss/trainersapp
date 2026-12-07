// Reads a bank statement export (CSV) of a Belgian bank (KBC, BNP Paribas Fortis, Belfius, ING,
// Argenta, ...). The columns differ per bank, so we look for them by name in the header row.

export type BankLine = { date: string; amount_cents: number; counterparty: string; message: string };

const DATE = ["datum", "date", "boekingsdatum", "uitvoeringsdatum", "date d'exécution", "date comptable", "valutadatum"];
const AMOUNT = ["bedrag", "amount", "montant"];
const NAME = ["naam tegenpartij", "naam van de tegenpartij", "naam begunstigde", "nom de la contrepartie", "counterparty name", "counterparty", "tegenpartij", "contrepartie"];
// Every column that can hold the message is used (KBC has a structured and a free one).
const MESSAGE = ["mededeling", "communication", "message", "omschrijving", "description", "details"];

function splitLine(line: string, sep: string) {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === sep && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

function find(header: string[], names: string[]) {
  for (const n of names) {
    const i = header.findIndex((h) => h === n);
    if (i >= 0) return i;
  }
  for (const n of names) {
    const i = header.findIndex((h) => h.includes(n));
    if (i >= 0) return i;
  }
  return -1;
}

// "1.234,56" / "-12,50" / "1234.56" / "1,234.56" -> cents.
export function parseAmount(v: string) {
  let s = v.replace(/[^\d,.-]/g, "");
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  return Math.round(Number(s) * 100);
}

// "31/12/2026", "31-12-2026", "31.12.2026", "2026-12-31" -> "2026-12-31".
export function parseDate(v: string) {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

export function parseBankCsv(text: string): { lines: BankLine[]; error?: "header" } {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  // The header is the first row that names a date and an amount column (some banks put a title above it).
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const sep = [";", ",", "\t"].sort((a, b) => rows[h].split(b).length - rows[h].split(a).length)[0];
    const header = splitLine(rows[h], sep).map((x) => x.toLowerCase());
    const iDate = find(header, DATE);
    const iAmount = find(header, AMOUNT);
    if (iDate < 0 || iAmount < 0) continue;
    const iName = find(header, NAME);
    const iMsgs = header.map((x, i) => (MESSAGE.some((n) => x.includes(n)) ? i : -1)).filter((i) => i >= 0);
    const lines: BankLine[] = [];
    for (const row of rows.slice(h + 1)) {
      const cols = splitLine(row, sep);
      const date = parseDate(cols[iDate] ?? "");
      const amount = parseAmount(cols[iAmount] ?? "");
      if (!date || !Number.isFinite(amount) || amount === 0) continue;
      lines.push({
        date,
        amount_cents: amount,
        counterparty: iName >= 0 ? (cols[iName] ?? "").slice(0, 200) : "",
        message: iMsgs.map((i) => cols[i] ?? "").filter(Boolean).join(" ").slice(0, 500),
      });
    }
    return { lines };
  }
  return { lines: [], error: "header" };
}
