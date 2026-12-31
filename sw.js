// Jewish Music — service worker (v1.25).
// Offline cache for the GitHub Pages web app. No push, no background sync,
// no Cloudflare. Served over https only; the APK's bundled file:// copy
// never registers this (see the guard in index.html).
'use strict';

var CACHE = 'jm-v247';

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
    // jm-v229: data network-first (was cache-first, so web users kept
    // a stale catalog until the cache name changed). cache:'no-cache'
    // revalidates past GitHub Pages' max-age=600 — 304 when unchanged,
    // fresh data when it changed — with the cached copy as the
    // offline fallback, same pattern as the shell below.
    // jm-v232: stale-while-revalidate — serve the cached catalog at
    // once (home must not wait on the network), refresh the cache in
    // the background. Explicit no-cache/reload requests (the catalog
    // live-refresh) still go network-first.
    // jm-v246: a query-stamped data URL is an explicit refresh (Check
    // now / catalog live fetch) — network-first, and stored under the
    // clean URL so the next plain read hits the fresh copy. iOS Safari
    // ignores fetch cache modes, so the stamp is the signal.
    var busted = url.search.indexOf('t=') !== -1;
    var networkFirst = busted || req.cache === 'no-cache' || req.cache === 'reload';
    var cleanUrl = url.origin + url.pathname;
    var network = fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(cleanUrl, copy); });
      }
      return res;
    });
    if (networkFirst) {
      event.respondWith(network.catch(function () {
        return caches.match(cleanUrl).then(function (hit) {
          if (hit) return hit;
          return new Response('', { status: 503, statusText: 'Offline' });
        });
      }));
    } else {
      event.respondWith(
        caches.match(cleanUrl).then(function (hit) {
          if (hit) { event.waitUntil(network.catch(function () {})); return hit; }
          return network;
        })
      );
    }
  } else if (isShell(url)) {
    // Shell + code: network-first so updates reach the user, cache fallback.
    // cache:'no-cache' revalidates with the server every time — a plain
    // fetch can return a stale copy from the CDN / browser HTTP cache
    // (GitHub Pages sets max-age=600), so the user kept seeing the old
    // version even after closing and reopening the app. With no-cache the
    // server answers 304 (use the cached copy) when nothing changed, or
    // 200 with the new file when it did — updates reach the phone at once.
    event.respondWith(
      fetch(req, { cache: 'no-cache' }).then(function (res) {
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
