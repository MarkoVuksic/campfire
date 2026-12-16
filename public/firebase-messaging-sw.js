// Every push is shown, also while the app is open on the screen. The Firebase SDK hides
// those, and iOS cancels the subscription of an app that receives pushes without showing them.
self.addEventListener('push', (event) => {
  event.waitUntil(showPush(event.data));
});

function showPush(data) {
  let notification = {};
  try {
    notification = data.json().notification ?? {};
  } catch {
    // An unreadable message still has to be shown, so the default text is used.
  }
  return self.registration.showNotification(notification.title ?? 'Vatra je upaljena!', {
    body: notification.body ?? 'Gori samo dva sata. Pridruži se!',
    icon: '/icons/icon-192.png',
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // A trial notification must not be counted as a response to a real one.
  event.waitUntil(openApp(event.notification.tag !== 'proba'));
});

async function openApp(fromPush) {
  const [client] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!client) return self.clients.openWindow(fromPush ? '/?src=push' : '/');
  if (fromPush) client.postMessage({ src: 'push' });
  return client.focus();
}

// A new version of this file takes over at once instead of waiting for the app to close.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
