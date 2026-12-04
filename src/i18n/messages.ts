import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import type { Locale } from "./config";

// Screen texts come from the database (table translation: one row per desc_id and
// language). messages/<locale>.json holds the standard texts written with the code: they
// give the structure and are the fallback when a text is missing or the database cannot
// be reached. Texts are kept in memory for a minute per server instance.
type Messages = Record<string, unknown>;
const TTL_MS = 60_000;
const cache = new Map<Locale, { at: number; messages: Messages }>();

async function standardMessages(locale: Locale): Promise<Messages> {
  return (await import(`../../messages/${locale}.json`)).default as Messages;
}

async function databaseTexts(locale: Locale): Promise<Record<string, string>> {
  const { url, key } = supabaseEnv();
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(4000), cache: "no-store" }) },
  });
  const { data, error } = await db.rpc("translations", { p_lang: locale });
  if (error) throw error;
  return (data ?? {}) as Record<string, string>;
}

// Put "a.b.0.c" = text into a copy of the standard messages (numbers are list positions).
export function applyTexts(base: Messages, texts: Record<string, string>): Messages {
  const out = structuredClone(base) as Record<string, unknown>;
  for (const [descId, text] of Object.entries(texts)) {
    const parts = descId.split(".");
    let node: Record<string, unknown> = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      if (next === null || typeof next !== "object") node[parts[i]] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      node = node[parts[i]] as Record<string, unknown>;
    }
    const last = parts[parts.length - 1];
    if (typeof node[last] !== "object" || node[last] === null) node[last] = text;
  }
  return out;
}

export async function loadMessages(locale: Locale): Promise<Messages> {
  const hit = cache.get(locale);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.messages;
  const base = await standardMessages(locale);
  let messages = base;
  try {
    messages = applyTexts(base, await databaseTexts(locale));
  } catch (e) {
    console.error("translations: using standard texts", e);
    // Try the database again in 10 seconds instead of on every request.
    cache.set(locale, { at: Date.now() - TTL_MS + 10_000, messages: base });
    return base;
  }
  cache.set(locale, { at: Date.now(), messages });
  return messages;
}

// After an admin changed texts: this server instance shows them at once, others within a minute.
export function clearMessageCache() {
  cache.clear();
}
