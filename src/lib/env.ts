// Read at runtime (not inlined at build time), so one Docker image runs anywhere.
export function supabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set (see .env.example).");
  }
  return { url, key };
}

export function drawingUrl(path: string | null | undefined) {
  if (!path) return null;
  return `${supabaseEnv().url}/storage/v1/object/public/drawings/${path}`;
}
