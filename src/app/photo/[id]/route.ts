import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CLUB_PHOTOS } from "@/lib/club-photo";

// A photo of the club news, also for the public club page. The database decides each time whether it may be shown;
// the link to the file works for one minute only.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: path } = /^[0-9a-f-]{36}$/.test(id) ? await supabase.rpc("club_photo_path", { p_photo: id }) : { data: null };
  const { data } = path ? await supabase.storage.from(CLUB_PHOTOS).createSignedUrl(path as string, 60) : { data: null };
  const response = data?.signedUrl ? NextResponse.redirect(data.signedUrl) : new NextResponse(null, { status: 404 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
