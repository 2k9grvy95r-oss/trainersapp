"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { screenOf, type ScreenView } from "@/lib/usage";

// Remembers which screens are opened and sends them in one batch: every minute, after
// 20 screens, or when the app goes to the background. Light: no request per click.
const FLUSH_MS = 60_000;
const MAX_BATCH = 20;

export function UsageTracker() {
  const pathname = usePathname();
  const queue = useRef<ScreenView[]>([]);
  const last = useRef<{ s: string; at: number } | null>(null);
  const flushRef = useRef<() => void>(() => {});

  useEffect(() => {
    const flush = () => {
      if (!queue.current.length) return;
      const body = JSON.stringify(queue.current.splice(0, queue.current.length));
      try {
        if (!navigator.sendBeacon?.("/api/usage", new Blob([body], { type: "application/json" }))) {
          void fetch("/api/usage", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
        }
      } catch {
        // ignore: usage is best effort
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const timer = window.setInterval(flush, FLUSH_MS);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    flushRef.current = flush;
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  useEffect(() => {
    const s = screenOf(pathname);
    const now = Date.now();
    // The same screen again within 3 seconds (refresh, redirect) counts once.
    if (last.current && last.current.s === s && now - last.current.at < 3000) return;
    last.current = { s, at: now };
    queue.current.push({ s, t: new Date(now).toISOString() });
    if (queue.current.length >= MAX_BATCH) flushRef.current();
  }, [pathname]);

  return null;
}
