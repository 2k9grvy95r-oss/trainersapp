import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { pictureOf, shownOf, STROKES } from "@/lib/technique";

// All strokes, each with the picture of the contact.
export default async function TechniqueListPage() {
  await requireUser();
  const t = await getTranslations("technique");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/guide" className="text-sm text-slate-500 hover:text-brand">← {t("toGuide")}</Link>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {STROKES.map((s) => (
          <li key={s}>
            <Link href={`/guide/technique/${s}`} className="card flex h-full flex-col gap-1 p-2 hover:border-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pictureOf(shownOf(s)[0].kind, "contact")} width={480} height={400} loading="lazy" alt="" className="w-full rounded-xl bg-[#070d14]" />
              <span className="px-1 pb-1 font-semibold">{t(`stroke.${s}.name`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
