import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

export default async function GroupsPage() {
  const t = await getTranslations("groups");
  const tk = await getTranslations("groupKind");
  const { supabase } = await requireUser();
  const { data: groups } = await supabase
    .from("training_group")
    .select("id, name, kind, club(name), province(name), wing(name), season!inner(is_current)")
    .eq("season.is_current", true)
    .order("name");

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {!groups?.length ? (
        <p className="card text-slate-600">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {groups.map((g) => {
            const owner = (g.club ?? g.province ?? g.wing) as unknown as { name: string } | null;
            return (
              <li key={g.id}>
                <Link href={`/groups/${g.id}`} className="card block hover:border-brand">
                  <div className="font-semibold">{g.name}</div>
                  <div className="text-sm text-slate-600">
                    {owner?.name} · {tk(g.kind)}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
