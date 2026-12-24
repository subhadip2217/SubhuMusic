// SubhuMusic Web service worker — caches the app shell only (never audio,
// never third-party anything). Keeps the player opening instantly offline.
const CACHE = "subhumusic-web-v1";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/index.html", "/icon.svg", "/manifest.webmanifest"])));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith("/api/") || e.request.method !== "GET") return; // audio/API always live
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request).then((m) => m || caches.match("/index.html")))
  );
});
