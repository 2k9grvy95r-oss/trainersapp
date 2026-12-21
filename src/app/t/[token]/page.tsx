import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import { LiveTournament, type PublicData } from "./live-tournament";

export const metadata: Metadata = { title: "Tornooi live" };

// Public live page of a tournament (no login): opened from the QR code in the hall.
// Only the series the tournament leader published are shown.
export default async function TournamentLivePage({ params }: PageProps<"/t/[token]">) {
  const { token } = await params;
  const t = await getTranslations("tournaments.live");
  const supabase = await createClient();
  const { data } = /^[0-9a-f]{16,64}$/.test(token) ? await supabase.rpc("tournament_public", { p_token: token }) : { data: null };
  if (!data) {
    return (
      <main className="mx-auto w-full max-w-xl p-6">
        <h1 className="page-title">{t("title")}</h1>
        <p className="card mt-4 text-slate-700">{t("notFound")}</p>
      </main>
    );
  }
  const { url, key } = supabaseEnv();
  return <LiveTournament url={url} anonKey={key} token={token} initial={data as PublicData} />;
}
