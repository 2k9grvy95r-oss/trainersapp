import { getTranslations } from "next-intl/server";

/** Members and fees are managed only in the club's own Nextcloud: where to find them. */
export async function MembersCloud({ url }: { url: string }) {
  const t = await getTranslations("membersCloud");
  return (
    <section className="card flex flex-col gap-2 text-sm">
      <h2 className="font-semibold">{t("title")}</h2>
      <p className="text-slate-600">{t("help")}</p>
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn-secondary self-start">{t("open")}</a>
    </section>
  );
}
