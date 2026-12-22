// Service worker: keeps the training of today usable without wifi in the sports hall.
// - app files (/_next/static, and the 3D players in /3d) are kept after the first visit;
// - training pages (live timer, evaluate, print) and the start page are kept each time
//   they load, and shown from the phone when there is no connection;
// - "Klaar voor offline" on a training stores its pages in advance.
// Forms on the evaluate page are queued by the page itself (see offline-forms.tsx).
// The tournament desk (/tournaments/<id>/play) keeps its own queue (src/lib/tournament/sync.ts).
const STATIC = "static-v1";
const PAGES = "pages-v1";
const DRAWINGS = "drawings-v1"; // exercise drawings (public storage), shown in the timer
const DRAWING_RE = /\/storage\/v1\/object\/public\/drawings\//;
const PAGE_RE = /^\/(?:$|trainings\/[0-9a-f-]{36}(?:\/(?:live|evaluate|print))?$|tournaments\/[0-9a-f-]{36}\/(?:play|print)$)/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC && k !== PAGES && k !== DRAWINGS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function cachePage(request, response) {
  if (response.ok && response.type === "basic" && !response.redirected) {
    const cache = await caches.open(PAGES);
    await cache.put(request.url.split("?")[0], response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (DRAWING_RE.test(url.pathname)) {
    // Drawings never change under the same name: phone first, then the network.
    event.respondWith(
      caches.open(DRAWINGS).then(async (cache) => {
        const hit = await cache.match(req.url);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === "opaque") cache.put(req.url, res.clone());
        return res;
      }),
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Logging out: forget the pages of this person.
  if (url.pathname.startsWith("/auth/signout")) {
    event.waitUntil(caches.delete(PAGES));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/3d/")) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }
  const isPage = req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html");
  if (isPage && PAGE_RE.test(url.pathname) && !req.headers.has("rsc")) {
    event.respondWith(
      fetch(req)
        .then((res) => cachePage(req, res))
        .catch(async () => (await caches.match(url.origin + url.pathname, { cacheName: PAGES })) ||
          new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>" +
            "<body style='font-family:system-ui;padding:24px'><h1>Geen verbinding</h1>" +
            "<p>Deze pagina staat niet op je gsm. Open de training vooraf en tik op ‘Klaar voor offline’.</p>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } })),
    );
  }
});

// Store the pages of one training (and the app files they need) in advance.
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "precache" || !Array.isArray(data.paths)) return;
  event.waitUntil((async () => {
    const pages = await caches.open(PAGES);
    const statics = await caches.open(STATIC);
    let ok = 0;
    for (const path of data.paths) {
      if (!PAGE_RE.test(path)) continue;
      try {
        const res = await fetch(path, { headers: { Accept: "text/html" }, credentials: "same-origin" });
        if (!res.ok || res.redirected) continue;
        const html = await res.clone().text();
        await pages.put(self.location.origin + path, res);
        const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)]+/g) || [])];
        await Promise.all(assets.map(async (a) => {
          if (await statics.match(a)) return;
          const r = await fetch(a);
          if (r.ok) await statics.put(a, r);
        }));
        // The exercise drawings of the timer, so they show without wifi too.
        const drawings = await caches.open(DRAWINGS);
        const urls = [...new Set(html.match(/https?:\/\/[^"'\s\\]+\/storage\/v1\/object\/public\/drawings\/[^"'\s\\]+/g) || [])];
        await Promise.all(urls.map(async (u) => {
          if (await drawings.match(u)) return;
          try {
            const r = await fetch(u, { mode: "no-cors" });
            await drawings.put(u, r);
          } catch {
            // skip this drawing
          }
        }));
        ok++;
      } catch {
        // offline: skip
      }
    }
    if (event.source) event.source.postMessage({ type: "precached", count: ok });
  })());
});

// Push notifications (see /api/notify): show them, and open the right page on a tap.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(self.registration.showNotification(data.title || "Tafeltennis App", {
    body: data.body || "",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: data.tag,
    renotify: !!data.tag,
    data: { url: data.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin) && "focus" in w) {
        await w.focus();
        if ("navigate" in w) await w.navigate(url);
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
