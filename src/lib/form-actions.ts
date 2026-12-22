import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseCents } from "@/lib/money";

// What every form action does: read a field, act as the logged-in user, and go back with a message
// (a key of "flash" in messages/*.json). The database decides who may do what.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NO_ID = "00000000-0000-0000-0000-000000000000";

export function str(fd: FormData, name: string) {
  return String(fd.get(name) ?? "").trim();
}
/** An id, or one that matches nothing. */
export function uuid(fd: FormData, name: string) {
  const v = str(fd, name);
  return UUID.test(v) ? v : NO_ID;
}
export function uuidOrNull(fd: FormData, name: string) {
  const v = str(fd, name);
  return UUID.test(v) ? v : null;
}
export function uuids(fd: FormData, name: string) {
  return fd.getAll(name).map(String).filter((v) => UUID.test(v));
}
export function date(fd: FormData, name: string) {
  const v = str(fd, name);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
/** A whole number of at least `min`, or null. */
export function int(fd: FormData, name: string, min = 1) {
  const v = str(fd, name);
  const n = Number(v);
  return v !== "" && Number.isInteger(n) && n >= min ? n : null;
}
/** An amount in cents: 0 when empty, NaN when it is no amount. */
export function cents(fd: FormData, name: string) {
  const v = str(fd, name);
  if (!v) return 0;
  const n = parseCents(v);
  return n >= 0 ? n : NaN;
}
export function backTo(fd: FormData, fallback: string) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
}
export function done(path: string, msg: string): never {
  revalidatePath(path.split(/[?#]/)[0]);
  const [base, hash] = path.split("#");
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${msg}${hash ? `#${hash}` : ""}`);
}
export async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, userId: data.user.id };
}
export function errMsg(error: { code?: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "notAllowed";
  if (error.code === "23505") return "duplicate";
  if (error.code === "23514" || error.code === "22023" || error.code === "22P02" || error.code === "23502") return "missing";
  return "error";
}
