// Read at runtime (not inlined at build time), so one Docker image runs anywhere.
// Keep only scheme + host, so a pasted ".../rest/v1/" or a trailing slash still works.
export function normalizeSupabaseUrl(raw: string | undefined) {
  if (!raw) return undefined;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return undefined;
  }
}

export function supabaseEnv() {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = process.env.SUPABASE_ANON_KEY?.trim();
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set (see .env.example).");
  }
  return { url, key };
}

export function drawingUrl(path: string | null | undefined) {
  if (!path) return null;
  return `${supabaseEnv().url}/storage/v1/object/public/drawings/${path}`;
}
