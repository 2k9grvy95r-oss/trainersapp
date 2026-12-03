"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";

// Reloads the chat only when a new message arrives (Supabase Realtime), instead of polling.
// A slow check every minute stays as a safety net if the live connection drops.
export function LiveChatRefresh({ url, anonKey, channelId }: { url: string; anonKey: string; channelId: string }) {
  const router = useRouter();
  useEffect(() => {
    const supabase = createBrowserClient(url, anonKey);
    const channel = supabase
      .channel(`chat-${channelId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "chat_message", filter: `channel_id=eq.${channelId}` },
        () => router.refresh(),
      )
      .subscribe();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [url, anonKey, channelId, router]);
  return null;
}
