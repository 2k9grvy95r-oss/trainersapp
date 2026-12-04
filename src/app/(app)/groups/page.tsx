import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

export default async function GroupsPage() {
  const t = await getTranslations("groups");
  const tk = await getTranslations("groupKind");
  const { supabase } = await requireUser();
  const { data: groups } = await supabase
    .from("training_group")
    .select("id, name, kind, club(name), province(name), wing(name), season!inner(is_current), group_member(count)")
    .eq("season.is_current", true)
    .order("name");

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{t("title")}</h1>
      {!groups?.length ? (
        <p className="card text-slate-600">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {groups.map((g) => {
            const owner = (g.club ?? g.province ?? g.wing) as unknown as { name: string } | null;
            return (
              <li key={g.id}>
                <Link href={`/groups/${g.id}`} className="card flex items-center gap-3">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-ink text-lg font-black text-white">
                    {(g.group_member as unknown as { count: number }[])?.[0]?.count ?? 0}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-bold">{g.name}</span>
                    <span className="truncate text-sm text-slate-500">
                      {owner?.name} · {tk(g.kind)}
                    </span>
                  </span>
                  <span className="text-slate-400" aria-hidden>
                    ›
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
