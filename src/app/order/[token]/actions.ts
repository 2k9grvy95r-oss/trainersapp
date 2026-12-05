"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Public order form of an event (eat day): the token in the link is the key.
function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}

export async function placeOrder(fd: FormData) {
  const token = str(fd, "token");
  const base = `/order/${encodeURIComponent(token)}`;
  const lines: { item: string; quantity: number }[] = [];
  for (const [key, value] of fd.entries()) {
    const m = key.match(/^qty:([0-9a-f-]{36})$/);
    const q = Math.round(Number(String(value) || "0"));
    if (m && Number.isFinite(q) && q > 0) lines.push({ item: m[1], quantity: Math.min(q, 99) });
  }
  if (!str(fd, "name")) redirect(`${base}?msg=missing`);
  if (!lines.length) redirect(`${base}?msg=orderEmpty`);
  const email = str(fd, "email");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) redirect(`${base}?msg=invalidEmail`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("place_order", {
    p_token: token,
    p_name: str(fd, "name"),
    p_email: email || null,
    p_phone: str(fd, "phone") || null,
    p_shift: str(fd, "shift_id") || null,
    p_lines: lines,
    p_note: str(fd, "note") || null,
  });
  if (error) redirect(`${base}?msg=${error.code === "42501" ? "orderClosed" : error.code === "22023" ? "missing" : "error"}`);
  const r = data as { reference: string; total_cents: number };
  redirect(`${base}?ref=${encodeURIComponent(r.reference)}&total=${r.total_cents}&mail=${email ? 1 : 0}`);
}
