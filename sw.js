const CACHE = "our-money-v14";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon.png?v=5"
];

self.addEventListener("install", event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(APP_SHELL))
  );
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // Only remove older RuMi-owned caches. Never touch other apps' caches or site storage.
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(key => key.startsWith("our-money-") && key !== CACHE)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  const isAppDocument =
    url.origin === self.location.origin &&
    (
      url.pathname.endsWith("/app.js") ||
      url.pathname.endsWith("/index.html") ||
      event.request.mode === "navigate"
    );

  if (isAppDocument) {
    // Always try the newest app code first; use cached content only when offline.
    event.respondWith(
      fetch(event.request, { cache: "no-cache" }).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => caches.match(event.request))
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;

      return fetch(event.request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      });
    })
  );
});
