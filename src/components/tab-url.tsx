"use client";

import { useEffect } from "react";

// When a hub part was opened from the referring page (after a form), put ?tab= back in
// the address, so the next form on this part also comes back here.
export function TabUrl({ tab }: { tab: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("tab") === tab) return;
    url.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", url);
  }, [tab]);
  return null;
}
