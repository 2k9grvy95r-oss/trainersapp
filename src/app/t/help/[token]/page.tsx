import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import type { State } from "@/lib/tournament/engine.ts";
import { PlayBoard } from "@/app/(app)/tournaments/[id]/play/play-board";

export const metadata: Metadata = { title: "Uitslagen ingeven", robots: { index: false } };

// Entering results as a helper (no login): opened from the link or QR code the tournament leader made.
// The database lets this link only save results, for this tournament, until its date.
export default async function HelperPage({ params }: PageProps<"/t/help/[token]">) {
  const { token } = await params;
  const supabase = await createClient();
  const { data } = /^[0-9a-f]{32}$/.test(token) ? await supabase.rpc("tournament_helper_state", { p_token: token }) : { data: null };
  if (!data) {
    const t = await getTranslations("tournaments");
    return (
      <main className="mx-auto w-full max-w-xl p-6">
        <h1 className="page-title">{t("helperTitle")}</h1>
        <p className="card mt-4 text-slate-700">{t("helperInvalid")}</p>
      </main>
    );
  }
  const { helper, ...state } = data as State & { helper: string };
  const { url, key } = supabaseEnv();
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 p-4">
      <PlayBoard url={url} anonKey={key} initial={state} helper={{ token, name: helper }} />
    </main>
  );
}
