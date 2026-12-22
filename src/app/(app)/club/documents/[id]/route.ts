import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Opens an uploaded document of a wing or the federation. The bucket is private: the database
// decides whether this user may read it, and the link to the file works for one minute only.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: doc } = await supabase.from("board_document").select("url, storage_path").eq("id", id).maybeSingle();
  let target: string | null = doc?.url ?? null;
  if (!target && doc?.storage_path) {
    const { data } = await supabase.storage.from("regulations").createSignedUrl(doc.storage_path, 60);
    target = data?.signedUrl ?? null;
  }
  const response = target
    ? NextResponse.redirect(target)
    : new NextResponse("Document niet gevonden / Document introuvable / Document not found", { status: 404 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
