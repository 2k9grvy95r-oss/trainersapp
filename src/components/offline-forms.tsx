"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { enqueue, flushQueue, readQueue, send, tryAgainLater } from "@/lib/offline-queue";

// Makes the forms with data-offline="<kind>" work without a connection: they are sent
// through /api/offline-sync, and kept on the phone when the network is gone.
export function OfflineForms() {
  const t = useTranslations("offline");
  const router = useRouter();
  const [note, setNote] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    const update = () => setWaiting(readQueue().length);
    const flush = async () => {
      const n = await flushQueue();
      update();
      if (n > 0) {
        setNote({ text: t("synced", { count: n }), tone: "ok" });
        router.refresh();
      }
    };
    const onSubmit = async (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      const kind = form.dataset.offline;
      if (!kind) return;
      // Capture phase on document: runs before React's own form handling, so the server
      // action is not started (it would fail without a connection).
      e.preventDefault();
      e.stopPropagation();
      const entries = [...new FormData(form).entries()].map(([k, v]) => [k, String(v)] as [string, string]);
      try {
        if (!navigator.onLine) throw new Error("offline");
        const res = await send(kind, entries);
        if (!res.ok) throw new Error(tryAgainLater(res.status) ? "offline" : "rejected");
        setNote({ text: t("saved"), tone: "ok" });
        router.refresh();
      } catch (err) {
        if (err instanceof Error && err.message === "rejected") {
          setNote({ text: t("error"), tone: "warn" });
          return;
        }
        enqueue({ kind, entries, path: location.pathname });
        update();
        setNote({ text: t("queued"), tone: "warn" });
      }
    };
    update();
    void flush();
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("online", flush);
    window.addEventListener("offline-queue", update);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("online", flush);
      window.removeEventListener("offline-queue", update);
    };
  }, [router, t]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(timer);
  }, [note]);

  if (!note && !waiting) return null;
  return (
    <div role="status" className="fixed inset-x-4 bottom-20 z-20 mx-auto max-w-md md:bottom-4">
      <p className={`rounded-lg px-3 py-2 text-sm shadow ${note?.tone === "warn" || waiting ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
        {note?.text ?? ""} {waiting > 0 ? t("waiting", { count: waiting }) : ""}
      </p>
    </div>
  );
}
