/* MapSpot service worker.
 * - Network-first for page navigations (falls back to the cached app shell offline).
 * - Cache-first for same-origin static assets (Vite emits content-hashed files under /assets/).
 * - Never touches cross-origin traffic (Firebase, Google Maps), which manage their own caching.
 * - Handles notification clicks so proximity alerts focus or reopen the right map.
 * __BUILD_ID__ is replaced at build time (see vite.config.js) so each deploy gets a fresh cache.
 */
const BUILD_ID = "__BUILD_ID__";
const CACHE = `mapspot-${BUILD_ID}`;
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/favicon.png", "/favicon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mapspot-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(url) {
  return url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never touch Firebase reserved paths (/__/auth/handler, /__/auth/iframe, /__/firebase/init.json):
  // intercepting them can break sign-in and would poison the cached app shell.
  if (url.pathname.startsWith("/__/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && (url.pathname === "/" || url.pathname === "/index.html")) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put("/index.html", copy));
          }
          return res;
        })
        .catch(async () => (await caches.match("/index.html")) || (await caches.match("/")) || Response.error())
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client && client.url !== target) {
            try { await client.navigate(target); } catch { /* cross-scope navigation not allowed */ }
          }
          return;
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
