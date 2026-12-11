// Copyright © 2026 Dive_xplore. All rights reserved.
// Keeps Divexplore working offline (at the dive site) once it has been opened.
// Bump VERSION whenever a file below changes so phones fetch the new copy.
const VERSION = 'divexplore-4';
const FILES = ['./', 'index.html', 'engine.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png'];

self.addEventListener('install', e => {
  // 'reload' skips the browser's HTTP cache, so a new version never stores old copies.
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first, so updates arrive when online; the cache answers when offline.
// 'no-cache' asks the server whether a file changed (a tiny request when it hasn't), instead of
// reusing the browser's copy for the 10 minutes GitHub Pages allows, so updates show on the next load.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(res => {
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
