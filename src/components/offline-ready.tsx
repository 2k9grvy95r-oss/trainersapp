"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

// "Klaar voor offline": stores the live timer, evaluate and print pages of this training
// on the phone, so they open in a hall without wifi.
export function OfflineReady({ trainingId }: { trainingId: string }) {
  const t = useTranslations("offline");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function prepare() {
    if (!("serviceWorker" in navigator)) return setState("error");
    setState("busy");
    const reg = await navigator.serviceWorker.ready;
    const base = `/trainings/${trainingId}`;
    const done = new Promise<number>((resolve) => {
      const onMsg = (e: MessageEvent) => {
        if (e.data?.type === "precached") {
          navigator.serviceWorker.removeEventListener("message", onMsg);
          resolve(e.data.count as number);
        }
      };
      navigator.serviceWorker.addEventListener("message", onMsg);
      setTimeout(() => resolve(-1), 30000);
    });
    reg.active?.postMessage({ type: "precache", paths: ["/", base, `${base}/live`, `${base}/evaluate`, `${base}/print`] });
    const n = await done;
    setState(n >= 3 ? "done" : "error");
  }

  return (
    <button type="button" onClick={prepare} disabled={state === "busy"} className="btn-secondary">
      {state === "done" ? `✓ ${t("ready")}` : state === "busy" ? t("preparing") : state === "error" ? t("failed") : `📶 ${t("prepare")}`}
    </button>
  );
}
