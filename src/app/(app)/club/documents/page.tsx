import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { supabaseEnv } from "@/lib/env";

type Doc = { id: string; org: string; title: string; category: string; url: string | null; storage_path: string | null };

// Regulations of the wings and the federation, and the documents my clubs share with members.
export default async function DocumentsPage() {
  const t = await getTranslations("boardRoom");
  const tc = await getTranslations("clubHub");
  const { supabase } = await requireUser();
  const [{ data: pub }, { data: mine }] = await Promise.all([
    supabase.rpc("public_documents"),
    supabase.from("board_document").select("id, org_type, org_id, title, category, url, storage_path").eq("visibility", "members").order("title"),
  ]);
  const { url: base } = supabaseEnv();
  const href = (d: { url: string | null; storage_path: string | null }) =>
    d.url ?? `${base.replace(/\/$/, "")}/storage/v1/object/public/regulations/${d.storage_path}`;
  const groups = new Map<string, Doc[]>();
  for (const d of (pub ?? []) as Doc[]) groups.set(d.org, [...(groups.get(d.org) ?? []), d]);
  const own = (mine ?? []) as unknown as (Doc & { org_type: string })[];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{tc("documents")}</h1>
        <p className="page-sub">{tc("documentsSub")}</p>
      </div>
      <TabBack href="/club" label={tc("title")} tab={null} />
      {own.length > 0 && (
        <section className="card flex flex-col gap-2 text-sm">
          <h2 className="font-semibold">{t("clubDocuments")}</h2>
          <ul className="flex flex-col gap-1">
            {own.map((d) => (
              <li key={d.id}>
                <a href={href(d)} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{d.title}</a>
                <span className="ml-2 text-xs text-slate-500">{t(`cat_${d.category}`)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {[...groups.entries()].map(([org, docs]) => (
        <section key={org} className="card flex flex-col gap-2 text-sm">
          <h2 className="font-semibold">{org}</h2>
          <ul className="flex flex-col gap-1">
            {docs.map((d) => (
              <li key={d.id}>
                <a href={href(d)} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{d.title}</a>
                <span className="ml-2 text-xs text-slate-500">{t(`cat_${d.category}`)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!own.length && !groups.size && <p className="card text-sm text-slate-600">{t("noDocuments")}</p>}
    </div>
  );
}
