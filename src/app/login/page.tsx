import { getTranslations } from "next-intl/server";
import { LoginForm } from "./login-form";
import { LocalePicker } from "@/components/locale-picker";

export default async function LoginPage() {
  const t = await getTranslations("login");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="mt-1 text-slate-600">{t("intro")}</p>
      </div>
      <LoginForm />
      <LocalePicker />
    </main>
  );
}
