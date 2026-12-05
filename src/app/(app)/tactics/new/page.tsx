import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { BoardForm } from "../board-form";
import { matchInfo } from "../match-info";

export default async function NewTacticPage({ searchParams }: PageProps<"/tactics/new">) {
  const { match: m, msg } = await searchParams;
  const matchId = Array.isArray(m) ? m[0] : m;
  const t = await getTranslations("tactics");
  const tm = await getTranslations("matches");
  const { supabase } = await requireUser();
  const match = await matchInfo(supabase, matchId, tm("vs"));
  if (matchId) {
    const { data: may } = await supabase.rpc("can_comment_match", { p_match: matchId });
    if (!match || !may) notFound();
  }
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link href="/tactics" className="text-sm text-brand hover:underline">← {t("title")}</Link>
        <h1 className="page-title">{t("new")}</h1>
        {match && <p className="text-slate-600">{match.label}</p>}
      </div>
      <Flash msg={msg} />
      <BoardForm match={match} />
    </div>
  );
}
