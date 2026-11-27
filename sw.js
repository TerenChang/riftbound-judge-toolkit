const scope = self.registration.scope;
const cachePrefix = "riftbound-judge-toolkit:" + scope + ":";
const cacheName = cachePrefix + "13";
const indexUrl = new URL("index.html", scope).href;
const shell = [
  "index.html",
  "styles.css",
  "app.js",
  "model.mjs",
  "manifest.webmanifest",
  "icons/judge-192.png",
  "icons/judge-512.png"
].map(path => new URL(path, scope).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    shell.map(url => new Request(url, { cache: "reload" }))
  )));
});

self.addEventListener("message", event => {
  if (event.data === "activate-update") event.waitUntil(self.skipWaiting());
  if (event.data === "check-update") event.ports[0]?.postMessage("update-ready");
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  url.search = "";
  const asset = url.href === scope ? indexUrl : url.href;
  if (!shell.includes(asset)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(asset)) ?? fetch(request);
  })());
});
