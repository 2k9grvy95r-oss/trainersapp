import { NextResponse, type NextRequest } from "next/server";
import { strToU8, zipSync } from "fflate";
import { createClient } from "@/lib/supabase/server";

// GDPR export: everything the app keeps about one player, as GDPR_Export_<first>_<last>.zip.
// The database decides who may (the player, parents, guardians, club manager) and logs the export.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ player: string }> }) {
  const { player } = await params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "login" }, { status: 401 });

  const { data, error } = await supabase.rpc("personal_data_export", { p_player: player });
  if (error || !data) return NextResponse.json({ error: "not allowed" }, { status: 403 });

  const { data: usage } = await supabase.rpc("usage_export", { p_player: player });
  const parts: Record<string, unknown> = { ...(data as Record<string, unknown>), gebruik: usage ?? null };
  const profile = (parts.profiel ?? {}) as { first_name?: string; last_name?: string };
  const files: Record<string, Uint8Array> = {
    "LEESMIJ.txt": strToU8(
      [
        "Export van persoonsgegevens (GDPR) uit de Tafeltennis App.",
        `Gemaakt op ${new Date().toISOString()}.`,
        "",
        "Elk bestand bevat één onderdeel in JSON: profiel, club, klassement, ouders en voogden, groepen,",
        "aanwezigheden, afmeldingen, evaluaties, blessures, toestemmingen, het audit-overzicht",
        "(wie wanneer gegevens bekeek, wijzigde of exporteerde) en het gebruik van de app",
        "(logins en geopende schermen, enkel als de speler zelf een login heeft).",
      ].join("\n"),
    ),
  };
  for (const [name, value] of Object.entries(parts)) {
    files[`${name}.json`] = strToU8(JSON.stringify(value ?? null, null, 2));
  }
  const zip = zipSync(files, { level: 6 });
  const safe = (s?: string) => (s ?? "").normalize("NFD").replace(/[^\w-]+/g, "_").replace(/_+/g, "_");
  const filename = `GDPR_Export_${safe(profile.first_name)}_${safe(profile.last_name)}.zip`;
  return new NextResponse(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
