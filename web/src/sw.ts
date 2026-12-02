/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from "workbox-precaching";
import { clientsClaim } from "workbox-core";

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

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
