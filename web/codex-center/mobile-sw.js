'use strict';
// Only public offline assets are cached. API responses and authenticated pages stay on the network.
const CACHE = 'codex-status-offline-v1';
const PUBLIC = ['/mobile-offline.html', '/mobile.css', '/mobile-client.js', '/mobile-icon.svg'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PUBLIC)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('codex-status-offline-') && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/mobile-offline.html')));
  } else if (PUBLIC.includes(url.pathname) && !url.search) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
  }
});
