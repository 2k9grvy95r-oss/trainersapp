import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { deleteTag, saveTag, setTagPlayers } from "../../actions";

// Tags (as in Ledenbeheer): free labels on members, e.g. "jeugd", "recreant", "bestuur",
// used to mail a part of the club and to charge membership fees per group.
export default async function TagsPage({ params, searchParams }: PageProps<"/club/[club]/tags">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/tags`;
  const t = await getTranslations("members");
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: tags }, { data: players }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_tag").select("id, name").eq("club_id", club).order("name"),
    supabase.from("player").select("id, first_name, last_name").eq("club_id", club).eq("active", true).is("deleted_at", null).order("last_name"),
  ]);
  if (!clubRow || !admin) notFound();
  const { data: links } = (tags ?? []).length
    ? await supabase.from("player_tag").select("tag_id, player_id").in("tag_id", (tags ?? []).map((x) => x.id))
    : { data: [] };
  const back = <input type="hidden" name="back" value={path} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("tags")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />
      <p className="text-xs text-slate-500">{t("tagsHelp")}</p>

      {(tags ?? []).map((tag) => {
        const members = new Set((links ?? []).filter((l) => l.tag_id === tag.id).map((l) => l.player_id));
        return (
          <section key={tag.id} className="card flex flex-col gap-2 text-sm">
            <details>
              <summary className="cursor-pointer font-semibold">{tag.name} ({members.size})</summary>
              <form action={setTagPlayers} className="mt-2 flex flex-col gap-2">
                <input type="hidden" name="tag_id" value={tag.id} />
                {back}
                <div className="grid max-h-72 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                  {(players ?? []).map((p) => (
                    <label key={p.id} className="flex items-center gap-2">
                      <input type="checkbox" name="player" value={p.id} defaultChecked={members.has(p.id)} />
                      {p.first_name} {p.last_name}
                    </label>
                  ))}
                </div>
                <button className="btn-primary self-start">{t("save")}</button>
              </form>
            </details>
            <form action={deleteTag} data-confirm className="self-end">
              <input type="hidden" name="id" value={tag.id} />
              {back}
              <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
            </form>
          </section>
        );
      })}

      <form action={saveTag} className="card flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="club_id" value={club} />
        {back}
        <label className="flex flex-1 flex-col gap-1">
          <span className="label">{t("newTag")}</span>
          <input name="name" required maxLength={40} className="input" placeholder={t("tagPlaceholder")} />
        </label>
        <button className="btn-primary">{t("add")}</button>
      </form>
    </div>
  );
}
