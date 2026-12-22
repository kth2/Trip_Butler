/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from "workbox-precaching";
import { clientsClaim } from "workbox-core";

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Photos that come with the app are kept once seen, so trips look right offline
// without making the first install heavy.
const PHOTOS = "photos-v1";
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.includes("/photos/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(PHOTOS);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok) event.waitUntil(cache.put(event.request, res.clone()));
      return res;
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data: { title?: string; body?: string; url?: string | null } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Trip Butler", {
      body: data.body || "",
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      data: { url: data.url || null },
      tag: data.title || "trip-butler",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url: string | null = event.notification.data?.url ?? null;
  event.waitUntil(
    (async () => {
      const appUrl = self.registration.scope + "#/alerts";
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if (c.url.startsWith(self.registration.scope)) {
          await (c as WindowClient).focus();
          (c as WindowClient).navigate(appUrl).catch(() => undefined);
          if (url) await self.clients.openWindow(url);
          return;
        }
      }
      await self.clients.openWindow(url || appUrl);
    })(),
  );
});
