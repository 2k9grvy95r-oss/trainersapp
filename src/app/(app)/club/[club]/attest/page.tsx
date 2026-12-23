import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { deleteAttest, saveAttest } from "../../year-actions";
import { SignatureBox } from "./signature-box";

// Set once by the club: who signs the attest for the health insurance fund. After that every member opens the
// own attest under "Mijn lidgeld", as soon as the fee is paid.
export default async function AttestSettingPage({ params, searchParams }: PageProps<"/club/[club]/attest">) {
  const { club } = await params;
  const sp = await searchParams;
  const t = await getTranslations("clubYear");
  const tc = await getTranslations("clubHub");
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: money }, { data: admin }, { data: row }] = await Promise.all([
    supabase.from("club").select("id, name, city").eq("id", club).maybeSingle(),
    supabase.rpc("org_can_money", { p_type: "club", p_org: club }),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_attest").select("signer_name, signer_role, place, signature, stamp").eq("club_id", club).maybeSingle(),
  ]);
  if (!clubRow || (!money && !admin)) notFound();
  const texts = { choose: t("choosePhoto"), clear: t("clear"), hint: t("drawHint") };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("attest")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href={`/org/club/${club}/finance`} label={tc("finance")} tab={null} />
      <Flash msg={sp.msg} />
      <p className="card text-sm text-slate-600">{t("attestHelp")}</p>
      <form action={saveAttest} className="card flex flex-col gap-4 text-sm">
        <input type="hidden" name="club_id" value={club} />
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1"><span className="label">{t("signerName")}</span><input name="signer_name" required maxLength={120} className="input" defaultValue={row?.signer_name ?? ""} /></label>
          <label className="flex flex-col gap-1"><span className="label">{t("signerRole")}</span><input name="signer_role" maxLength={80} className="input" defaultValue={row?.signer_role ?? t("signerRoleDefault")} /></label>
          <label className="flex flex-col gap-1"><span className="label">{t("place")}</span><input name="place" maxLength={80} className="input" defaultValue={row ? (row.place ?? "") : (clubRow.city ?? "")} /></label>
        </div>
        <SignatureBox name="signature" label={t("signature")} value={row?.signature ?? null} texts={texts} />
        <SignatureBox name="stamp" label={t("stamp")} value={row?.stamp ?? null} texts={texts} />
        <button className="btn-primary self-start">{t("save")}</button>
      </form>
      {row && (
        <form action={deleteAttest} data-confirm>
          <input type="hidden" name="club_id" value={club} />
          <button className="text-sm text-red-700 hover:underline">{t("attestDelete")}</button>
        </form>
      )}
    </div>
  );
}
