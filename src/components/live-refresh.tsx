"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";

// Reloads a live screen as soon as a point is tapped somewhere (Supabase Realtime on
// live_game; row level security decides which changes reach this user). A check every
// 30 seconds stays as a safety net when the live connection drops.
export function LiveRefresh({ url, anonKey, eventId }: { url: string; anonKey: string; eventId?: string }) {
  const router = useRouter();
  useEffect(() => {
    const supabase = createBrowserClient(url, anonKey);
    let pending: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      // Several taps in a row: one reload.
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        router.refresh();
      }, 400);
    };
    const channel = supabase
      .channel(`live-${eventId ?? "all"}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_game", ...(eventId ? { filter: `event_id=eq.${eventId}` } : {}) },
        refresh,
      )
      .subscribe();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (pending) clearTimeout(pending);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [url, anonKey, eventId, router]);
  return null;
}
