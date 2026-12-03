"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { sendMagicLink, signInWithPassword, type LoginState } from "./actions";

const initial: LoginState = { status: "idle" };

export function LoginForm() {
  const t = useTranslations("login");
  const [mode, setMode] = useState<"link" | "password">("link");
  const [linkState, linkAction, linkPending] = useActionState(sendMagicLink, initial);
  const [pwState, pwAction, pwPending] = useActionState(signInWithPassword, initial);

  if (mode === "link" && linkState.status === "sent") {
    return <p className="rounded-lg bg-green-50 p-4 text-green-900">{t("linkSent")}</p>;
  }

  const state = mode === "link" ? linkState : pwState;
  return (
    <form action={mode === "link" ? linkAction : pwAction} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("email")}
        <input name="email" type="email" required autoComplete="email" className="input" />
      </label>
      {mode === "password" && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("password")}
          <input name="password" type="password" required autoComplete="current-password" className="input" />
        </label>
      )}
      {state.status === "error" && (
        <p className="text-sm text-red-700">
          {t("error")}
          {state.message && <span className="mt-1 block font-mono text-xs">{state.message}</span>}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={linkPending || pwPending}>
        {mode === "link" ? t("sendLink") : t("signIn")}
      </button>
      <button
        type="button"
        className="text-sm text-slate-600 underline"
        onClick={() => setMode(mode === "link" ? "password" : "link")}
      >
        {mode === "link" ? t("usePassword") : t("useLink")}
      </button>
      {mode === "password" && <p className="text-xs text-slate-500">{t("forgot")}</p>}
    </form>
  );
}
