import { getLocale } from "next-intl/server";
import { setLocale } from "@/app/actions";
import { locales } from "@/i18n/config";

const LABELS = { nl: "Nederlands", fr: "Français", en: "English" } as const;

export async function LocalePicker() {
  const current = await getLocale();
  return (
    <div className="flex gap-2 text-sm">
      {locales.map((locale) => (
        <form key={locale} action={setLocale}>
          <input type="hidden" name="locale" value={locale} />
          <button
            type="submit"
            aria-current={locale === current}
            className={locale === current ? "font-semibold underline" : "text-slate-600 hover:underline"}
          >
            {LABELS[locale]}
          </button>
        </form>
      ))}
    </div>
  );
}
