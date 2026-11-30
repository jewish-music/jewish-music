// Jewish Music — service worker (v1.25).
// Offline cache for the GitHub Pages web app. No push, no background sync,
// no Cloudflare. Served over https only; the APK's bundled file:// copy
// never registers this (see the guard in index.html).
'use strict';

var CACHE = 'jm-v131';

var DATA_URLS = [
  'data/music.json',
  'data/women.json',
  'data/lyrics.json'
];

var SHELL_URLS = [
  'index.html',
  'css/app.css',
  'js/config.js',
  'js/catalog.js',
  'js/store.js',
  'js/api.js',
  'js/lyrics.js',
  'js/player-web.js',
  'js/player.js',
  'js/app.js'
];

function isData(url) {
  return url.pathname.indexOf('/data/') !== -1 &&
    url.pathname.slice(-5) === '.json';
}

function isShell(url) {
  return url.pathname === '/' ||
    url.pathname.slice(-11) === '/index.html' ||
    url.pathname.slice(-3) === '.js' ||
    url.pathname.slice(-4) === '.css';
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // addAll is all-or-nothing; fall back to per-file adds so one bad
      // file does not block the whole install.
      return cache.addAll(SHELL_URLS.concat(DATA_URLS)).catch(function () {
        return Promise.all(SHELL_URLS.concat(DATA_URLS).map(function (u) {
          return cache.add(u).catch(function () { /* skip missing file */ });
        }));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  if (isData(url)) {
    // Data chunks are large and versioned per release: cache-first.
    event.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
          }
          return res;
        });
      })
    );
  } else if (isShell(url)) {
    // Shell + code: network-first so updates reach the user, cache fallback.
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          if (url.pathname.slice(-3) === '.js' ||
              url.pathname.slice(-4) === '.css') {
            return new Response('', { status: 503, statusText: 'Offline' });
          }
          return caches.match('index.html');
        });
      })
    );
  }
  // Everything else (images, icons, manifest, YouTube, Supabase): pass through.
});
