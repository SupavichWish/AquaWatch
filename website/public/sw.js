// AquaWatch service worker: shows the alert notifications the server pushes to this device, even
// when the site isn't open, and opens the alert when one is tapped.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "AquaWatch: unusual water use", {
      body: data.body || "Open AquaWatch to check the alert.",
      tag: data.tag,
      renotify: Boolean(data.tag),
      requireInteraction: true,
      icon: "/icon.png",
      badge: "/icon.png",
      vibrate: [200, 100, 200],
      data: { url: data.url || "/alerts" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/alerts", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          return w.navigate(url).then((page) => (page || w).focus());
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
