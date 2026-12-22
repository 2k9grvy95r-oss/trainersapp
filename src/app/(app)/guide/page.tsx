import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";

type Section = { id: string; title: string; items: string[] };

// The training guide: a short summary of the booklet that comes with the exercise cards.
export default async function GuidePage() {
  await requireUser();
  const t = await getTranslations("guide");
  const tt = await getTranslations("technique");
  const sections = t.raw("sections") as Section[];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/trainings" className="text-sm text-brand hover:underline">
          ← {t("back")}
        </Link>
        <h1 className="page-title">📘 {t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <Link href="/guide/technique" className="card flex items-center justify-between gap-2 font-semibold hover:border-brand">
        {tt("fromGuide")}
        <span aria-hidden="true">→</span>
      </Link>
      <nav className="card flex flex-wrap gap-2 text-sm">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full bg-slate-100 px-2 py-0.5 hover:bg-slate-200">
            {s.title}
          </a>
        ))}
      </nav>
      {sections.map((s) => (
        <section key={s.id} id={s.id} className="card flex flex-col gap-2">
          <h2 className="font-semibold">{s.title}</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {s.items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-xs text-slate-500">{t("source")}</p>
    </div>
  );
}
