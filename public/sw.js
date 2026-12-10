/* EduPilot service worker — offline shell + safe read-through cache.
   Mutations are never cached: they go through the client outbox (src/lib/offline.ts). */
const VERSION = "edupilot-v2";
const SHELL = ["/login", "/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL).catch(() => {}))
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // mutations: network only (outbox handles offline)

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Never cache auth or sync endpoints
  if (
    url.pathname.startsWith("/api/auth/") ||
    url.pathname.startsWith("/api/sync/")
  ) {
    return;
  }

  // API reads: network-first, cache only successful (res.ok) GETs
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then(
            (hit) =>
              hit ||
              new Response(JSON.stringify({ ok: false, code: "offline" }), {
                headers: { "Content-Type": "application/json" },
                status: 503,
              })
          )
        )
    );
    return;
  }

  // HTML navigation requests: network-first so new builds/styles are always picked up
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("/login")))
    );
    return;
  }

  // Static assets & styles: stale-while-revalidate (only cache res.ok)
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