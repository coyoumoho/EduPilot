/* EduPilot service worker — offline shell + read-through cache of API GETs.
   Mutations are never cached: they go through the client outbox (src/lib/offline.ts). */
const VERSION = "edupilot-v1";
const SHELL = ["/login", "/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL).catch(() => {})));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // mutations: network only (outbox handles offline)
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // API reads: network-first, fall back to cached response when offline
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || new Response(JSON.stringify({ ok: false, code: "offline" }), { headers: { "Content-Type": "application/json" }, status: 503 })))
    );
    return;
  }

  // App shell & assets: cache-first with background refresh
  event.respondWith(
    caches.match(req).then((hit) => {
      const fetching = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit || fetching;
    })
  );
});
