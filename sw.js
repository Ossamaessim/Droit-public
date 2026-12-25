const CACHE_NAME = "droit-public-pwa-v17-network-first";
const APP_SHELL = ["./", "./index.html", "./style.css", "./script.js", "./pwa-register.js", "./supabase-config.js", "./auth.js", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-512-maskable.png"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
// Network first: fresh JS/HTML/CSS is used whenever the device is online; the cache is only a fallback offline.
// (The previous cache-first strategy kept old auth.js / supabase-config.js alive after updates.)
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => {
        if (cached) return cached;
        if (request.mode === "navigate") return caches.match("./index.html");
        return Promise.reject(new Error("Network unavailable"));
      }))
  );
});
