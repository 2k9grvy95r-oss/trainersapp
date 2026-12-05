import Link from "next/link";
import { getTranslations } from "next-intl/server";

// Shown when a page is not there or not visible in the chosen profile.
export default async function NotFound() {
  const t = await getTranslations("profileVisibility");
  return (
    <div className="card flex flex-col gap-2">
      <h1 className="page-title">{t("notFoundTitle")}</h1>
      <p className="text-sm text-slate-600">{t("notFoundText")}</p>
      <Link href="/" className="btn-primary self-start">
        {t("home")}
      </Link>
    </div>
  );
}
