// Service worker minimal : garde l'habillage de l'app (styles, script, icônes) disponible hors connexion.
// Ne touche jamais aux données (/api), à la connexion ni au flux de mise à jour instantanée.
const CACHE = "wishlist-v7";
const SHELL = ["/app.css", "/app.js", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/wallpapers/vagues.svg", "/wallpapers/fleurs.svg", "/wallpapers/coeurs.svg"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !SHELL.includes(u.pathname)) return;
  e.respondWith(fetch(e.request).then((r) => { const copie = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copie)); return r; }).catch(() => caches.match(e.request)));
});
