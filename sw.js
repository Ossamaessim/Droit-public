const CACHE_NAME = "droit-public-pwa-v19-network-first";
const APP_SHELL = ["./", "./index.html", "./admin.html", "./style.css", "./script.js", "./rich.js", "./auth.js", "./admin.js", "./pwa-register.js", "./supabase-config.js", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-512-maskable.png"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
// Network first: a fresh copy is used whenever the network answers; the cache is only a fallback (offline).
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request).then((cached) => cached || (request.mode === "navigate" ? caches.match("./index.html") : Promise.reject(new Error("Network unavailable")))))
  );
});
