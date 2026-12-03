import { getTranslations } from "next-intl/server";

export default async function ConsentDonePage({ searchParams }: PageProps<"/consent/done">) {
  const { status } = await searchParams;
  const t = await getTranslations("consentPage");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="card">{status === "ok" ? t("thanks") : t("invalid")}</p>
    </main>
  );
}
