/* Keeps the app's own files on the phone so it opens instantly, even with no signal.
   Each file is served from the phone, and a fresh copy is fetched for next time. So a new version shows up
   the second time the app is opened after an update, and there is no version number to remember to change.
   Payments never pass through here: requests to the sheet go to another address and are left alone. */
var CACHE = 'moneytree-files';
var FILES = ['./', 'demo.js', 'manifest.webmanifest', 'fonts/bricolage-latin.woff2', 'fonts/bricolage-latin-ext.woff2', 'icons/icon-180.png', 'icons/icon-192.png'];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'no-cache' }); }));
  }));
});
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  var key = req.mode === 'navigate' ? new URL('./', self.registration.scope).href : req.url; // one page, whatever is after the ?
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(key).then(function (hit) {
      var fresh = fetch(key, { cache: 'no-cache' }).then(function (res) {
        if (res.ok) return c.put(key, res.clone()).then(function () { return res; });
        return res;
      });
      if (!hit) return fresh;
      e.waitUntil(fresh.catch(function () {}));
      return hit;
    });
  }));
});
