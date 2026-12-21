import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import { loadState } from "@/lib/tournament/server.ts";
import { PrintSheets } from "./print-sheets";

// Printing match sheets, group sheets and the report (what to print: see PrintSheets).
// Kept by the service worker like the play page, so the sheets can also be printed without internet.
export default async function PrintPage({ params }: PageProps<"/tournaments/[id]/print">) {
  const { id } = await params;
  const { supabase } = await requireUser();
  const state = await loadState(supabase, id);
  if (!state) notFound();
  return <PrintSheets initial={state} supabaseUrl={supabaseEnv().url} />;
}
