// Keeps the app opening, with its last known data, when the network is down.
const SHELL = "adms-shell-v10";
const DATA = "adms-data-v1";
const FILES = [
  "/", "/web/css/app.css", "/web/css/map.css", "/web/css/tokens.css",
  "/web/css/views.css", "/web/js/alerts.js", "/web/js/app.js", "/web/js/basemap.js",
  "/web/js/charts.js", "/web/js/drawer.js", "/web/js/find.js", "/web/js/flat.js", "/web/js/geo.js", "/web/js/light.js", "/web/india.json", "/web/demo.json",
  "/web/js/guidance.js", "/web/js/history.js", "/web/js/icons.js", "/web/js/map.js",
  "/web/js/nav.js", "/web/js/places.js", "/web/js/plan.js", "/web/js/report.js",
  "/web/js/scenes.js", "/web/js/store.js", "/web/js/ui.js", "/web/js/views/about.js",
  "/web/js/views/activity.js", "/web/js/views/alerts.js", "/web/js/views/analytics.js", "/web/js/views/assistant.js",
  "/web/js/views/map.js", "/web/js/views/overview.js", "/web/js/views/places.js", "/web/js/views/response.js",
  "/web/js/views/safety.js", "/web/js/views/settings.js", "/web/js/views/sources.js", "/web/js/views/welcome.js",
  "/web/manifest.webmanifest", "/web/vendor/maplibre-gl.mjs", "/web/vendor/maplibre-gl-worker.mjs", "/web/vendor/maplibre-gl.css",
  "/web/icons/icon.svg", "/web/icons/icon-192.png", "/web/fonts/inter-latin.woff2", "/web/fonts/manrope-latin.woff2",
  "/web/fonts/plex-mono-latin.woff2",
];
// The simple picture of the Earth, zoom levels 0 to 3, so the map opens offline too.
for (let z = 0; z < 4; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) FILES.push(`/web/earth/${z}/${x}/${y}.webp`);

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
  else if (/^\/(feed|sources|incidents|near|zones|history|audit)(\/|$)/.test(url.pathname) && !url.pathname.endsWith(".xml"))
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
