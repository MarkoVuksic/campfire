// This listener must be registered before the Firebase SDK is loaded. Otherwise the SDK
// handles the click itself and opens the app without ?src=push.
self.addEventListener('notificationclick', (event) => {
  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil(openApp());
});

async function openApp() {
  const [client] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!client) return self.clients.openWindow('/?src=push');
  client.postMessage({ src: 'push' });
  return client.focus();
}

importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js');

// The configuration comes from app.js. Once initialised, the SDK displays console
// notifications by itself while the app is in the background.
firebase.initializeApp(JSON.parse(new URL(self.location).searchParams.get('config')));
firebase.messaging();
