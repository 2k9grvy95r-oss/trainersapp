import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { requestClubManager } from "./actions";

type Club = { id: string; name: string; city: string | null; tabt_code: string | null };
type Request = { id: string; status: string; created_at: string; club: { name: string } | null };

// "Ik ben clubverantwoordelijke": search your club and ask for the role.
export default async function ClubRequestPage({ searchParams }: PageProps<"/club-request">) {
  const { msg, q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? "";
  const t = await getTranslations("clubRequest");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: mine }, { data: clubs }] = await Promise.all([
    supabase.from("club_manager_request").select("id, status, created_at, club(name)").order("created_at", { ascending: false }).limit(10),
    query.length >= 2
      ? (() => {
          const safe = query.replace(/[,()%*\\]/g, " ");
          return supabase.from("club").select("id, name, city, tabt_code").eq("active", true)
            .or(`name.ilike.%${safe}%,tabt_code.ilike.%${safe}%,city.ilike.%${safe}%`).order("name").limit(20);
        })()
      : Promise.resolve({ data: [] as Club[] }),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <Link href="/more" className="text-sm text-slate-600">← {t("back")}</Link>
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-sm text-slate-600">{t("intro")}</p>
      <Flash msg={msg} />

      {(mine ?? []).length > 0 && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("mine")}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {((mine ?? []) as unknown as Request[]).map((r) => (
              <li key={r.id}>
                {r.club?.name} · {t(`status.${r.status}`)} · {format.dateTime(new Date(r.created_at), { dateStyle: "medium" })}
              </li>
            ))}
          </ul>
        </section>
      )}

      <form className="flex gap-2">
        <input name="q" defaultValue={query} placeholder={t("search")} aria-label={t("search")} className="input flex-1" />
        <button className="btn-secondary">{t("find")}</button>
      </form>

      {query.length >= 2 && !(clubs ?? []).length && <p className="text-sm text-slate-600">{t("none")}</p>}
      <ul className="flex flex-col gap-2">
        {((clubs ?? []) as Club[]).map((c) => (
          <li key={c.id} className="card flex flex-col gap-2">
            <div>
              <p className="font-semibold">{c.name}</p>
              <p className="text-sm text-slate-500">{[c.tabt_code, c.city].filter(Boolean).join(" · ")}</p>
            </div>
            <form action={requestClubManager} className="flex flex-col gap-2">
              <input type="hidden" name="club_id" value={c.id} />
              <textarea name="message" rows={2} maxLength={500} placeholder={t("message")} aria-label={t("message")} className="input" />
              <button className="btn-primary self-start">{t("button")}</button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
