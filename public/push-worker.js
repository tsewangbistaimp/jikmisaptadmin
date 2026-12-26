// Shows guest alerts on the phone, also when the staff website is closed.
// The phone runs this small file in the background. It keeps no data and
// doesn't change how pages load.
//
// The server sends: { "title": "...", "body": "...", "url": "/ai-chats?chat=...", "tag": "..." }

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // Not readable: show the general alert below.
  }
  // An alert must always be shown, or the iPhone takes the permission away.
  event.waitUntil(
    self.registration.showNotification(data.title || "Jikmis Admin", {
      body: data.body || "A guest sent a message.",
      icon: "/icons/icon-192.png",
      tag: data.tag,
      // A newer message of the same guest replaces the older alert, with sound again.
      renotify: Boolean(data.tag),
      data: { url: data.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only pages of this website.
  let url = new URL("/ai-chats", self.location.origin);
  try {
    const wanted = new URL(event.notification.data?.url, self.location.origin);
    if (wanted.origin === self.location.origin) url = wanted;
  } catch {
    // No page given: open AI Chats.
  }
  event.waitUntil(open(url.href));
});

async function open(href) {
  const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (!page) return self.clients.openWindow(href);
  await page.focus();
  // The page changes itself, without loading again (src/lib/push-alerts.ts).
  page.postMessage({ type: "open", url: href });
}
