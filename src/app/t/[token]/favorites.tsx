"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as e from "@/lib/tournament/engine.ts";
import type { Fav } from "@/components/tournament-search-results";

// Favourite players on the live page, without logging in: kept in this browser (per tournament).
// With notifications on, the phone's push address and the favourites' entries are sent to the
// database (tournament_watch_set), which pushes a message when a favourite is called to a table
// and when their match is finished.

type Push = "loading" | "unsupported" | "ios" | "denied" | "off" | "on" | "busy";

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const read = (k: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function useFavorites(token: string, state: e.State, supabase: SupabaseClient) {
  const t = useTranslations("tournaments.favorites");
  const favKey = `tfav:${token}`;
  const pushKey = `tfavpush:${token}`;
  const [keys, setKeys] = useState<string[]>([]);
  const [push, setPush] = useState<Push>("loading");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // localStorage only exists in the browser: read it after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKeys(read(favKey));
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches;
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setPush(ios && !standalone ? "ios" : "unsupported");
      if (Notification.permission === "denied") return setPush("denied");
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setPush(sub && localStorage.getItem(pushKey) === "1" ? "on" : "off");
    })().catch(() => setPush("unsupported"));
  }, [favKey, pushKey]);

  const sync = useCallback(async (list: string[]) => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return false;
    const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    const { error } = await supabase.rpc("tournament_watch_set", {
      p_token: token, p_endpoint: json.endpoint, p_p256dh: json.keys.p256dh, p_auth: json.keys.auth,
      p_entries: e.peopleEntryIds(state, list), p_locale: document.documentElement.lang || "nl",
    });
    return !error;
  }, [supabase, token, state]);

  const save = (list: string[]) => {
    setKeys(list);
    localStorage.setItem(favKey, JSON.stringify(list));
    if (push === "on") void sync(list);
  };

  const fav: Fav = {
    has: (k) => keys.includes(k),
    toggle: (p) => save(keys.includes(p.key) ? keys.filter((k) => k !== p.key) : [...keys, p.key]),
    star: t("star"),
    unstar: t("unstar"),
  };

  async function turnOn() {
    setFailed(false);
    setPush("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setPush(permission === "denied" ? "denied" : "off");
      const { data: vapid } = await supabase.rpc("vapid_public_key");
      if (!vapid) throw new Error("no push key");
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      if (!(await reg.pushManager.getSubscription())) {
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(String(vapid)) });
      }
      if (!(await sync(keys))) throw new Error("save failed");
      localStorage.setItem(pushKey, "1");
      setPush("on");
    } catch {
      setFailed(true);
      setPush("off");
    }
  }

  async function turnOff() {
    setPush("busy");
    // Keep the phone's subscription (the app may use it too): only stop following here.
    await sync([]).catch(() => false);
    localStorage.removeItem(pushKey);
    setPush("off");
  }

  const panel = (
    <div className="card flex flex-col gap-2 text-sm">
      {push === "on" && <p>{t("notifyIsOn")}</p>}
      {(push === "off" || push === "busy") && (
        <button type="button" className="btn-primary self-start" disabled={push === "busy" || !keys.length} onClick={turnOn}>{t("notifyOn")}</button>
      )}
      {push === "on" && <button type="button" className="btn-secondary self-start" onClick={turnOff}>{t("notifyOff")}</button>}
      {push === "ios" && <p className="text-slate-600">{t("ios")}</p>}
      {push === "denied" && <p className="text-slate-600">{t("denied")}</p>}
      {push === "unsupported" && <p className="text-slate-600">{t("unsupported")}</p>}
      {failed && <p className="text-red-700">{t("failed")}</p>}
    </div>
  );

  return { keys, fav, panel, title: t("tab"), empty: t("empty") };
}
