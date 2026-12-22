"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseCents } from "@/lib/money";
import { isOrgType } from "@/lib/club";
import { parseBankCsv } from "@/lib/bank-csv";

// Club package 3 "Geld": bank statements, sponsors, equipment. The database checks who may.

function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
function uuid(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^[0-9a-f-]{36}$/.test(v) ? v : null;
}
function cents(fd: FormData, name: string) {
  const v = str(fd, name);
  return v ? parseCents(v) : null;
}
function url(fd: FormData, name: string) {
  const u = str(fd, name);
  return /^https?:\/\/\S+$/.test(u) ? u : null;
}
function backTo(fd: FormData) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : "/club";
}
function done(path: string, msg: string, extra = ""): never {
  revalidatePath(path.split("?")[0]);
  redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${msg}${extra}`);
}
function errMsg(error: { code?: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "notAllowed";
  if (error.code === "23505") return "duplicate";
  if (error.code === "54000") return "tooMany";
  if (error.code === "23514" || error.code === "22023" || error.code === "22P02") return "missing";
  return "error";
}
async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return supabase;
}
function org(fd: FormData) {
  const type = str(fd, "org_type");
  const id = uuid(fd, "org_id");
  if (!isOrgType(type) || !id) redirect("/club");
  return { org_type: type, org_id: id };
}

// --- Bank statements ---------------------------------------------------------------------

export async function importBankCsv(fd: FormData) {
  const supabase = await client();
  const o = org(fd);
  const back = backTo(fd);
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) done(back, "missing");
  if (file.size > 2_000_000) done(back, "badFile");
  const buf = await file.arrayBuffer();
  // Most banks export UTF-8; some still use Windows-1252.
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf);
  const { lines, error } = parseBankCsv(text);
  if (error || !lines.length) done(back, "badCsv");
  const { data, error: rpcError } = await supabase.rpc("import_bank_lines", { p_type: o.org_type, p_org: o.org_id, p_lines: lines });
  if (rpcError) done(back, errMsg(rpcError) ?? "error");
  const r = data as { new: number; matched: number };
  done(back, "bankImported", `&new=${r.new}&matched=${r.matched}`);
}

export async function bookBankLine(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd);
  const { error } = await supabase.rpc("book_bank_line", {
    p_line: uuid(fd, "id"),
    p_category: uuid(fd, "category_id"),
    p_description: str(fd, "description") || null,
    p_ignore: str(fd, "ignore") === "1",
  });
  done(back, errMsg(error) ?? "saved");
}

// --- Sponsors -----------------------------------------------------------------------------

export async function saveSponsor(fd: FormData) {
  const supabase = await client();
  const o = org(fd);
  const back = backTo(fd);
  const name = str(fd, "name");
  if (!name) done(back, "missing");
  const row = {
    ...o,
    name,
    contact: str(fd, "contact") || null,
    email: str(fd, "email") || null,
    phone: str(fd, "phone") || null,
    website: url(fd, "website"),
    note: str(fd, "note") || null,
    active: fd.get("active") !== "off",
  };
  const id = uuid(fd, "id");
  const { error } = id ? await supabase.from("sponsor").update(row).eq("id", id) : await supabase.from("sponsor").insert(row);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteSponsor(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd);
  const { error } = await supabase.from("sponsor").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

export async function saveDeal(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd);
  const season = str(fd, "season");
  const amount = cents(fd, "amount") ?? 0;
  if (!season || Number.isNaN(amount)) done(back, "missing");
  const row = {
    sponsor_id: uuid(fd, "sponsor_id"),
    season,
    amount_cents: amount,
    in_kind: str(fd, "in_kind") || null,
    return_service: str(fd, "return_service") || null,
    status: ["proposed", "agreed", "requested", "paid", "cancelled"].includes(str(fd, "status")) ? str(fd, "status") : "proposed",
    contract_url: url(fd, "contract_url"),
  };
  const id = uuid(fd, "id");
  const { error } = id ? await supabase.from("sponsor_deal").update(row).eq("id", id) : await supabase.from("sponsor_deal").insert(row);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteDeal(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd);
  const { error } = await supabase.from("sponsor_deal").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}

// --- Equipment ----------------------------------------------------------------------------

export async function saveMaterial(fd: FormData) {
  const supabase = await client();
  const o = org(fd);
  const back = backTo(fd);
  const name = str(fd, "name");
  const value = cents(fd, "value");
  if (!name || Number.isNaN(value)) done(back, "missing");
  const row = {
    ...o,
    name,
    category: str(fd, "category") || null,
    quantity: Math.max(0, Number(str(fd, "quantity")) || 0),
    location: str(fd, "location") || null,
    bought_on: /^\d{4}-\d{2}-\d{2}$/.test(str(fd, "bought_on")) ? str(fd, "bought_on") : null,
    value_cents: value,
    condition: ["new", "good", "worn", "broken"].includes(str(fd, "condition")) ? str(fd, "condition") : "good",
    note: str(fd, "note") || null,
    updated_at: new Date().toISOString(),
  };
  const id = uuid(fd, "id");
  const { error } = id ? await supabase.from("material").update(row).eq("id", id) : await supabase.from("material").insert(row);
  done(back, errMsg(error) ?? "saved");
}

export async function deleteMaterial(fd: FormData) {
  const supabase = await client();
  const back = backTo(fd);
  const { error } = await supabase.from("material").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "saved");
}
