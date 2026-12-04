"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { reportError } from "@/lib/report-error";

// Shown when a page fails; the error is reported so the admin hears about it.
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("errorPage");
  useEffect(() => {
    // Server errors are already logged on the server (digest only here).
    if (!error.digest) reportError(error);
  }, [error]);
  return (
    <div className="card flex flex-col gap-3">
      <h1 className="text-xl font-bold">{t("title")}</h1>
      <p className="text-slate-600">{t("text")}</p>
      <button onClick={reset} className="btn-primary self-start">
        {t("retry")}
      </button>
    </div>
  );
}
