"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

// Asks "are you sure?" before a form with data-confirm is sent (deleting something), or when
// only one of its buttons deletes, before that button is used. Listens on the window in the
// capture phase, so it runs before React sends the form.
export function ConfirmDelete() {
  const t = useTranslations("flash");
  useEffect(() => {
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLElement;
      if (!form.hasAttribute("data-confirm") && !e.submitter?.hasAttribute("data-confirm")) return;
      if (window.confirm(t("confirmDelete"))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("submit", onSubmit, true);
    return () => window.removeEventListener("submit", onSubmit, true);
  }, [t]);
  return null;
}
