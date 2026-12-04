import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { decideClubManager } from "../club-request/actions";

type Request = {
  id: string;
  requester_name: string | null;
  requester_email: string | null;
  message: string | null;
  created_at: string;
  club: { id: string; name: string; tabt_code: string | null } | null;
};

// Admin, national TD and wing TD: approve or reject "ik ben clubverantwoordelijke".
export default async function ClubRequestsPage({ searchParams }: PageProps<"/club-requests">) {
  const { msg } = await searchParams;
  const t = await getTranslations("clubRequest");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data: approver } = await supabase.rpc("is_club_manager_approver");
  if (!approver) notFound();
  const { data } = await supabase
    .from("club_manager_request")
    .select("id, requester_name, requester_email, message, created_at, club(id, name, tabt_code)")
    .eq("status", "pending")
    .order("created_at");
  const list = (data ?? []) as unknown as Request[];

  return (
    <div className="flex flex-col gap-4">
      <Link href="/more" className="text-sm text-slate-600">← {t("back")}</Link>
      <h1 className="text-2xl font-bold">{t("approveTitle")}</h1>
      <p className="text-sm text-slate-600">{t("approveIntro")}</p>
      <Flash msg={msg} />
      {!list.length ? (
        <p className="card text-slate-600">{t("noneOpen")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((r) => (
            <li key={r.id} className="card flex flex-col gap-2">
              <p className="font-semibold">
                {r.requester_name} <span className="font-normal text-slate-500">({r.requester_email})</span>
              </p>
              <p className="text-sm">
                {t("forClub", { club: `${r.club?.name ?? ""}${r.club?.tabt_code ? ` (${r.club.tabt_code})` : ""}` })} ·{" "}
                {format.relativeTime(new Date(r.created_at))}
              </p>
              {r.message && <p className="rounded bg-slate-100 p-2 text-sm">{r.message}</p>}
              <form action={decideClubManager} className="flex gap-2">
                <input type="hidden" name="request_id" value={r.id} />
                <button name="approve" value="1" className="btn-primary">{t("approve")}</button>
                <button name="approve" value="0" className="btn-secondary">{t("reject")}</button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
