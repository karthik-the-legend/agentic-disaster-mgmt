// Keeps the app opening, with its last known data, when the network is down.
const SHELL = "adms-shell-v2";
const DATA = "adms-data-v1";
const FILES = [
  "/", "/web/css/app.css", "/web/manifest.webmanifest",
  "/web/js/app.js", "/web/js/ui.js", "/web/js/map.js", "/web/js/detail.js", "/web/js/store.js", "/web/js/icons.js", "/web/js/guidance.js",
  "/web/vendor/maplibre-gl.mjs", "/web/vendor/maplibre-gl-worker.mjs", "/web/vendor/maplibre-gl.css",
  "/web/fonts/barlow-latin-400-normal.woff2", "/web/fonts/barlow-latin-500-normal.woff2",
  "/web/fonts/barlow-latin-600-normal.woff2", "/web/fonts/barlow-semi-condensed-latin-500-normal.woff2",
  "/web/fonts/barlow-semi-condensed-latin-600-normal.woff2", "/web/fonts/barlow-semi-condensed-latin-700-normal.woff2",
  "/web/icons/icon.svg", "/web/icons/icon-192.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first everywhere: an alert screen must never prefer an old answer.
async function networkFirst(request, cacheName, key = request) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (!hit) throw err;
    // Marked, so the page can say that what it shows is not live.
    const headers = new Headers(hit.headers);
    headers.set("X-From-Cache", "1");
    return new Response(hit.body, { status: hit.status, headers });
  }
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (e.request.mode === "navigate" && url.pathname === "/") e.respondWith(networkFirst(e.request, SHELL, "/"));
  else if (url.pathname.startsWith("/web/")) e.respondWith(networkFirst(e.request, SHELL));
  else if (/^\/(feed|sources|incidents|near)(\/|$)/.test(url.pathname) && !url.pathname.endsWith(".xml"))
    e.respondWith(networkFirst(e.request, DATA));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = `/#${e.notification.data?.id ?? ""}`;
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then((list) =>
      list.length ? list[0].navigate(target).then((c) => c?.focus()) : self.clients.openWindow(target)),
  );
});
