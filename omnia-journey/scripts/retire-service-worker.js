// Deploy at /sw.js with the rollback frontend to release previously installed clients.
self.addEventListener("message", (event) => {
  if (event.data?.type === "SNOOZE_RELEASE") {
    event.ports[0]?.postMessage({ commit: "rollback", cacheRevision: "rollback" });
  }
  if (event.data?.type === "SNOOZE_ACTIVATE") {
    event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.length === 1 && windows[0].id === event.source?.id) await self.skipWaiting();
      else event.ports[0]?.postMessage({ deferred: true });
    })());
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const shellCaches = (await caches.keys()).filter((key) => key.startsWith("snooze-control-shell-"));
    await Promise.all(shellCaches.map((key) => caches.delete(key)));
    await self.registration.unregister();
  })());
});
