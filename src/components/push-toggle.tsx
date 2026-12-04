"use client";

import { useEffect, useState } from "react";
import { removePushSubscription, savePushSubscription } from "@/app/(app)/more/notification-actions";

type State = "loading" | "unsupported" | "ios" | "denied" | "off" | "on" | "busy";

type Labels = { on: string; off: string; turnOn: string; turnOff: string; unsupported: string; ios: string; denied: string; failed: string };

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// "Meldingen op deze gsm": asks the browser for permission and registers this phone.
export function PushToggle({ vapidKey, labels }: { vapidKey: string | null; labels: Labels }) {
  const [state, setState] = useState<State>("loading");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !vapidKey) {
        setState(ios && !standalone ? "ios" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, [vapidKey]);

  async function turnOn() {
    setFailed(false);
    setState("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState(permission === "denied" ? "denied" : "off");
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey!) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const ok = await savePushSubscription({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, userAgent: navigator.userAgent });
      if (!ok) throw new Error("save failed");
      setState("on");
    } catch {
      setFailed(true);
      setState("off");
    }
  }

  async function turnOff() {
    setState("busy");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await removePushSubscription(sub.endpoint);
      await sub.unsubscribe();
    }
    setState("off");
  }

  if (state === "loading") return null;
  if (state === "unsupported" || state === "ios" || state === "denied") {
    return <p className="text-sm text-slate-600">{labels[state]}</p>;
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <span className="text-sm">{state === "on" ? labels.on : labels.off}</span>
        <button type="button" disabled={state === "busy"} onClick={state === "on" ? turnOff : turnOn} className={state === "on" ? "btn-secondary" : "btn-primary"}>
          {state === "on" ? labels.turnOff : labels.turnOn}
        </button>
      </div>
      {failed && <p className="text-sm text-red-700">{labels.failed}</p>}
    </div>
  );
}
