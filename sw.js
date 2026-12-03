/* LOCKED IN service worker – shows push notifications while the site is closed and opens Check-in on tap.
   No caching on purpose (so GitHub Pages updates are never stale). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

try {
  importScripts('js/config.js');
  const F = (self.LOCKEDIN_CONFIG || {}).FIREBASE;
  if (F && F.apiKey && !/PASTE/.test(F.apiKey)) {
    importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
    firebase.initializeApp(F);
    // The backend sends data-only messages, so we build the notification ourselves (icon, tag, click target).
    firebase.messaging().onBackgroundMessage(p => {
      const d = p.data || {};
      return self.registration.showNotification(d.title || 'LOCKED IN', {
        body: d.body || '', icon: 'assets/logo.webp', badge: 'assets/logo.webp', tag: d.tag || undefined, data: { url: d.url || './?go=chk' }
      });
    });
  }
} catch (e) { /* push not configured – local notifications still work */ }

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './?go=chk', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { if (c.navigate) c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
