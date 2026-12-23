import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { supabaseEnv } from "@/lib/env";
import { checkPhoto, deleteNews, deletePhoto, saveNews } from "../../open-actions";
import { NewsPhotoUpload } from "./news-photo-upload";

type Photo = { id: string; caption: string | null; checked: boolean; created_at: string; club_news_person: { player_id: string | null }[] };
type News = { id: string; title: string; body: string; public: boolean; created_at: string; club_news_photo: Photo[] };
type Youth = { player_id: string; name: string; allowed: boolean };

// News of the club with photos. A photo with a young member on it is only shown with the consent of a parent.
export default async function ClubNewsPage({ params, searchParams }: PageProps<"/club/[club]/news">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/news`;
  const t = await getTranslations("open");
  const tc = await getTranslations("clubHub");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const [{ data: clubRow }, { data: admin }, { data: newsData }, { data: youthData }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("club_news").select("id, title, body, public, created_at, club_news_photo(id, caption, checked, created_at, club_news_person(player_id))")
      .eq("club_id", club).order("created_at", { ascending: false }).limit(40),
    supabase.rpc("club_photo_youth", { p_club: club }),
  ]);
  if (!clubRow) notFound();
  const news = (newsData ?? []) as unknown as News[];
  const youth = (youthData ?? []) as Youth[];
  const allowed = new Set(youth.filter((y) => y.allowed).map((y) => y.player_id));
  const refused = youth.filter((y) => !y.allowed);
  const { url, key } = supabaseEnv();
  const back = <input type="hidden" name="back" value={path} />;
  // Same rule as club_photo_ok in the database; there it decides, here it only explains.
  const why = (p: Photo) => (!p.checked ? "photoTodo" : p.club_news_person.some((x) => !x.player_id || !allowed.has(x.player_id)) ? "photoStopped" : null);
  const fields = (n?: News) => (
    <>
      <input type="hidden" name="club_id" value={club} />
      {n && <input type="hidden" name="id" value={n.id} />}
      <input name="title" required maxLength={150} className="input" defaultValue={n?.title} placeholder={t("newsTitle")} aria-label={t("newsTitle")} />
      <textarea name="body" rows={4} maxLength={5000} className="input" defaultValue={n?.body} placeholder={t("newsBody")} aria-label={t("newsBody")} />
      <label className="flex items-center gap-2"><input type="checkbox" name="public" defaultChecked={n?.public} />{t("newsPublic")}</label>
      <label className="flex items-center gap-2"><input type="checkbox" name="announce" />{t("newsAnnounce")}</label>
      <button className="btn-primary self-start">{n ? t("save") : t("newsAdd")}</button>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("news")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={tc("title")} tab={null} />
      <Flash msg={sp.msg} />
      {admin && (
        <details className="card text-sm" open={!news.length}>
          <summary className="cursor-pointer font-semibold">{t("newsNew")}</summary>
          <form action={saveNews} className="mt-2 flex flex-col gap-2">
            {fields()}
            <p className="text-xs text-slate-500">{t("photoAfter")}</p>
          </form>
        </details>
      )}
      {!news.length && <p className="card text-sm text-slate-600">{t("noNews")}</p>}
      {news.map((n) => {
        const photos = [...n.club_news_photo].sort((a, b) => a.created_at.localeCompare(b.created_at));
        return (
          <article key={n.id} id={n.id} className="card flex scroll-mt-28 flex-col gap-3 text-sm">
            <header>
              <h2 className="text-base font-bold">{n.title}</h2>
              <p className="text-xs text-slate-500">
                {format.dateTime(new Date(n.created_at), { day: "numeric", month: "long", year: "numeric" })}{admin && n.public && ` · ${t("alsoPublic")}`}
              </p>
            </header>
            {n.body && <p className="whitespace-pre-line text-slate-700">{n.body}</p>}
            {photos.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {photos.map((p) => {
                  const reason = admin ? why(p) : null;
                  return (
                    <figure key={p.id} className={`flex flex-col gap-1 ${reason ? "rounded-lg border-2 border-amber-300 p-2" : ""}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- opened through /photo, which checks the consent */}
                      <img src={`/photo/${p.id}`} alt={p.caption ?? n.title} loading="lazy" className={`w-full rounded-lg object-contain ${reason ? "opacity-60" : ""}`} />
                      {p.caption && <figcaption className="text-xs text-slate-600">{p.caption}</figcaption>}
                      {reason && <p className="text-xs font-semibold text-amber-900">{t(reason)}</p>}
                      {admin && (
                        <details open={reason === "photoTodo"}>
                          <summary className="cursor-pointer text-xs text-brand">{t("photoWho")}</summary>
                          <form action={checkPhoto} className="mt-1 flex flex-col gap-2">
                            <input type="hidden" name="id" value={p.id} />
                            {back}
                            <p className="text-xs text-slate-600">{t("photoWhoHelp")}</p>
                            <div className="grid max-h-60 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                              {youth.filter((y) => y.allowed).map((y) => (
                                <label key={y.player_id} className="flex items-center gap-2">
                                  <input type="checkbox" name="player" value={y.player_id} defaultChecked={p.club_news_person.some((x) => x.player_id === y.player_id)} />{y.name}
                                </label>
                              ))}
                            </div>
                            {refused.length > 0 && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-800">{t("photoRefused", { names: refused.map((y) => y.name).join(", ") })}</p>}
                            <input name="caption" maxLength={200} className="input" defaultValue={p.caption ?? ""} placeholder={t("caption")} aria-label={t("caption")} />
                            <label className="flex items-start gap-2"><input type="checkbox" name="complete" required className="mt-1" />{t("photoComplete")}</label>
                            <button className="btn-secondary self-start">{t("photoShow")}</button>
                          </form>
                          <form action={deletePhoto} data-confirm className="mt-2">
                            <input type="hidden" name="id" value={p.id} />
                            {back}
                            <button className="text-xs text-red-700 hover:underline">{t("photoDelete")}</button>
                          </form>
                        </details>
                      )}
                    </figure>
                  );
                })}
              </div>
            )}
            {admin && (
              <div className="flex flex-col gap-2 border-t border-slate-100 pt-2">
                <NewsPhotoUpload key={photos.length} url={url} anonKey={key} club={club} newsId={n.id} back={`${path}#${n.id}`} texts={{ add: t("photoAdd"), busy: t("photoBusy"), failed: t("photoFailed") }} />
                <details>
                  <summary className="cursor-pointer text-xs text-brand">{t("newsEdit")}</summary>
                  <form action={saveNews} className="mt-2 flex flex-col gap-2">{fields(n)}</form>
                  <form action={deleteNews} data-confirm className="mt-2">
                    <input type="hidden" name="id" value={n.id} />
                    {back}
                    <button className="text-xs text-red-700 hover:underline">{t("newsDelete")}</button>
                  </form>
                </details>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
