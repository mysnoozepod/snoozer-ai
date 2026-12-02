const release = /* RELEASE */ null;
const cachePrefix = "snooze-control-shell-";
const cacheName = cachePrefix + release.cacheRevision;
const assets = new Set(release.assets);
const navigation = /^\/(?:index\.html|welcome|start|what-to-expect|assessment|results|ask-snoozer|sleep-essentials|pod\/[^/]+|cart|checkout\/[^/]+|snoozepod|shop|products\/[^/]+|faqs|financing|explore|explore-dev|shop-with-snoozer|asksnoozer\/explore|ask-snoozer\/explore|dev\/pod-lab)?\/?$/;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll(release.assets.map((url) => new Request(url, { cache: "reload", credentials: "omit" })));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const previous = (await caches.keys()).filter((key) => key.startsWith(cachePrefix) && key !== cacheName);
    await Promise.all(previous.slice(0, -1).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SNOOZE_RELEASE") {
    event.ports[0]?.postMessage({ commit: release.commit, cacheRevision: release.cacheRevision });
  }
  if (event.data?.type === "SNOOZE_ACTIVATE") {
    event.waitUntil((async () => {
      const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const appTabs = tabs.filter((tab) => navigation.test(new URL(tab.url).pathname));
      if (appTabs.length === 1 && appTabs[0].id === event.source?.id) {
        await self.skipWaiting();
      } else {
        event.ports[0]?.postMessage({ deferred: true });
      }
    })());
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && navigation.test(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match("/index.html")) || fetch(request)));
    return;
  }
  if (url.search || !assets.has(url.pathname)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) => {
    const saved = await cache.match(url.pathname);
    if (!saved) return fetch(request);
    const range = request.headers.get("range");
    if (!range || request.destination !== "audio") return saved;
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) return saved;
    const body = await saved.blob();
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), body.size - 1) : body.size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + body.size } });
    return new Response(body.slice(start, end + 1), { status: 206, headers: {
      "Content-Type": body.type || "audio/mpeg", "Content-Range": `bytes ${start}-${end}/${body.size}`,
      "Content-Length": end + 1 - start, "Accept-Ranges": "bytes",
    } });
  }));
});
