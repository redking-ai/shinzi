// Shinzi Service Worker (Offline App Shell + Push Notifications)
const CACHE_NAME = 'shinzi-v7';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.addAll(['/', '/index.html', '/manifest.json', '/icon-192.png']);
        // Parse index.html to pre-cache all Vite hashed JS/CSS bundles immediately!
        const res = await fetch('/index.html', { cache: 'no-store' });
        if (res.ok) {
          const html = await res.text();
          const assetMatches = html.match(/(?:src|href)=["'](\/assets\/[^"']+)["']/g) || [];
          const assetUrls = assetMatches
            .map((m) => m.replace(/^(?:src|href)=["']/, '').replace(/["']$/, ''))
            .filter(Boolean);
          if (assetUrls.length > 0) {
            await cache.addAll(Array.from(new Set(assetUrls)));
          }
        }
      } catch {}
    })()
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// Network-first with 2.5s timeout (prevents 0MB fake-data hang) + offline cache fallback
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin || reqUrl.pathname.startsWith('/api/')) return;

  const isJsOrCss = reqUrl.pathname.endsWith('.js') || reqUrl.pathname.endsWith('.css');

  event.respondWith(
    (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetch(event.request, { signal: controller.signal });
        clearTimeout(timer);
        const cType = (res.headers.get('content-type') || '').toLowerCase();
        // Reject carrier captive-portal HTML when requesting JS/CSS
        if (res && res.status === 200 && !(isJsOrCss && cType.includes('text/html'))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
          return res;
        }
      } catch {
        clearTimeout(timer);
      }

      const cached = await caches.match(event.request, { ignoreSearch: true });
      if (cached) return cached;
      if (event.request.mode === 'navigate') {
        const rootCached = (await caches.match('/')) || (await caches.match('/index.html'));
        if (rootCached) return rootCached;
      }
      return new Response('', { status: 504, statusText: 'Offline' });
    })()
  );
});

// Handle messages from client to show notification with high priority
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options } = event.data;
    self.registration.showNotification(title, options);
  }
});

// REAL WEB PUSH (Fires even when app is closed, killed, or screen locked)
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { text: event.data.text() };
    }
  }

  // Completely suppress browser/Chrome call notifications! Calls are handled exclusively by native Android app.
  const isCallEvent = data.type === 'incoming_call' || data.type === 'call' || data.type === 'call_ended' || data.type === 'call_declined';
  if (isCallEvent) {
    return;
  }

  // Never notify self-messages
  if (data.senderUid && data.recipientUid && data.senderUid === data.recipientUid) {
    return;
  }

  const title = data.title || 'Shinzi';

  const options = {
    body: data.body || data.text || 'You received a new message',
    icon: data.icon || '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || `shinzi-${Date.now()}`,
    renotify: true,
    vibrate: [200, 100, 200],
    data: {
      url: data.url || '/',
      type: data.type,
      callId: data.callId,
      convId: data.convId,
    },
    actions: [],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};

  if (event.action === 'decline') {
    if (notifData.callId) {
      event.waitUntil(
        fetch('/api/decline-call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callId: notifData.callId, convId: notifData.convId || '' }),
        }).catch(() => {})
      );
    }
    return;
  }

  let urlToOpen = notifData.url || '/';
  if (event.action === 'answer') {
    urlToOpen = `/call?id=${notifData.callId || ''}&conv=${notifData.convId || ''}&autoAnswer=true`;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
