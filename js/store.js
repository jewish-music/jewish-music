/* Jewish Music — local store: settings, favorites, playlists, history,
   Smart Mixes, PIN lock. localStorage-backed; syncs to backend when signed in. */
(function () {
  'use strict';
  var KEY = 'jm-store-v1';
  var BAK_KEY = 'jm-store-v1.bak'; // last good copy — recovery if KEY is torn/corrupt

  // Playlist ids: 'pl_' + Date.now().toString(36) collides when two
  // playlists are created in the same millisecond — a bulk import /
  // restore made the second playlist read/write as the first (audit A).
  // A per-process counter + random suffix keeps ids unique even in one
  // millisecond, and the id stays URL-safe (playlist ids go in routes).
  var _plSeq = 0;
  function newPlaylistId() {
    _plSeq += 1;
    return 'pl_' + Date.now().toString(36) + '_' + _plSeq.toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // Keys set through the store that are not in DEFAULTS (kept, with their
  // expected type, so a stored null cannot break boot).
  var EXTRA_TYPES = { deviceId: 'string', listLayout: 'string', songFlags: 'map' };

  // Coerce a loaded value to the type its key is supposed to have, so a
  // stored null (or a wrong-typed value from an older build) can never
  // throw on boot — e.g. favorites: null used to break isFav().
  function validValue(k, v) {
    var d = DEFAULTS[k];
    if (d !== undefined) {
      if (Array.isArray(d)) return Array.isArray(v) ? v : [];
      if (d === null) return (v === null || (v && typeof v === 'object')) ? v : null; // user
      if (typeof d === 'object') return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
      if (typeof d === 'number') return (typeof v === 'number' && isFinite(v)) ? v : d;
      if (typeof d === 'boolean') return (typeof v === 'boolean') ? v : d;
      if (typeof d === 'string') return (typeof v === 'string') ? v : d;
      return v;
    }
    var want = EXTRA_TYPES[k];
    if (want === 'map') return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    if (want === 'string') return (typeof v === 'string') ? v : '';
    return v; // unknown key: pass through
  }

  var DEFAULTS = {
    theme: 'gold',                 // v1.24: 'gold' (Dark Gold) | 'oled' (Pure Black) | 'midnight'
    settingsUpdatedAt: 0,          // ms timestamp of the last local change to a synced setting (voiceFilter/blockVideos/eqPreset/theme) — the sync merge only applies server settings when the server copy is newer
    voiceFilter: 'all',            // 'all' | 'hide-women'  (women's voices filter)
    blockVideos: false,
    pin: '',                        // 4-digit PIN; empty = no PIN lock
    pinLockVideos: false,           // PIN required to change block-videos
    pinLockVoices: false,           // PIN required to change women's filter
    eqEnabled: false, eqPreset: 'Flat', eqBands: [0, 0, 0, 0, 0],
    volumeLeveling: false, crossfade: 0, gapless: true,
    audioQualityWifi: 'high', audioQualityMobile: 'medium',
    dataSaver: false, offlineOnly: false, wifiOnlyDownloads: false,
    acapellaOnly: false, autoSefira: true, // jm-v204: autoSefira turns Acapella Only on by itself during Sefirat HaOmer and the Three Weeks
    noAcapella: false, // jm-v227: hide vocal & acapella tracks (only songs with instruments). Off (both flags false) shows everything.
    autoQueue: true, keepAwake: false,
    // Stream C: keep playing similar songs when a list ends. The native
    // player already auto-queues (PlayerManager.autoQueueMore, driven by
    // autoQueue); this key is the JS-side switch for the web/PC player,
    // and the toggle on the Up Next screen. It follows autoQueue unless
    // the user already picked it (see the constructor below).
    autoplay: true,
    queue: [],                     // Stream C: Up Next queue, array of videoIds (persisted so another stream can sync it across devices)
    monoAudio: false, balance: 0, playbackSpeed: 1,
    autoPauseDisconnect: true, headsetDoubleTap: 'next', headsetTripleTap: 'prev',
    videoQuality: 'auto', requireLogin: false,
    streamSources: { WEB_REMIX: true, TVHTML5: true, visionOS: true, WEB_CREATOR: false, SABR: false },
    sleepTimer: 0,
    // Per-user locks set by the admin for THIS account (from the profile
    // row at sign-in). When set, the matching filter/download is forced
    // on and its toggle cannot be changed (see App.applyUserLocks).
    // Cleared on sign-out. v1.16: these used to be loaded and then ignored.
    adminLocks: { videos: false, womenVoices: false, downloads: false },
    favorites: {},                   // videoId -> true
    favoritesRemoved: {},           // videoId -> true: tombstones for unfavorited songs, synced so an unfavorite propagates instead of resurrecting on the next merge
    playlists: [],                  // {id, name, songs:[videoId], created}
    downloads: {},                  // videoId -> {size, date}
    history: [],                    // {videoId, at, finished}
    recentSearches: [],             // recent search queries, most recent first (max 8)
    listSort: 'default',            // Stream A: 'default' | 'title' | 'singer' | 'newest' | 'longest'
    hiddenSongs: {}, hiddenArtists: {},
    songRatings: {},                // Stream D: videoId -> 'up' | 'down' (thumbs train the mixes)
    curated: [],                    // admin curated playlists (from backend overlay)
    banner: '',                     // admin announcement banner (from overlay)
    user: null,                     // {username, token, isAdmin}
    activity: [],                    // local activity log (admin view mirrors backend)
    // Stream G: taste + private listening + time-of-day Home.
    privateSession: false,          // when ON, plays are NOT recorded in history
    tasteBans: {},                  // banned artistId/videoId -> true (kept out of mixes)
    excludedFromTaste: {},          // videoId -> true (one listen taken out of taste/stats)
    timeOfDayHome: true             // Home suggestions shift with the time of day
  };

  function Store() {
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    this._saveFailed = false; // set while a save keeps failing (one toast per episode)
    this._storeCorrupt = false;
    var saved = null, raw = null;
    try {
      raw = localStorage.getItem(KEY);
      if (raw) {
        try { saved = JSON.parse(raw); }
        catch (e) {
          // Primary unreadable (torn write / crash) — try the backup
          // before giving up and starting empty.
          try {
            var bak = localStorage.getItem(BAK_KEY);
            if (bak) { saved = JSON.parse(bak); raw = bak; }
          } catch (e2) { saved = null; }
          if (!saved) {
            // Both copies unreadable: do NOT silently start empty.
            this._storeCorrupt = true;
            try { window.dispatchEvent(new CustomEvent('jm-store-corrupt')); } catch (e3) {}
          }
        }
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          var self = this;
          Object.keys(saved).forEach(function (k) { self.data[k] = validValue(k, saved[k]); });
          // Keep a backup of the good copy we just loaded.
          try { localStorage.setItem(BAK_KEY, raw); } catch (e4) {}
        }
      }
    } catch (e) { /* private mode etc. — run in memory */ }
    // v1.32: sign-in survives APK updates. WebView localStorage is
    // PER-ORIGIN, and the app runs on file:// sometimes and https://
    // other times (bundled-first, reload-to-live), so a sign-in stored
    // under one origin is invisible under the other and an update
    // looked like a sign-out. The native shell keeps a copy in
    // SharedPreferences (origin-independent, survives updates); when
    // this origin has no user, restore it from there and persist it
    // for this origin too. Web/PC has no JM bridge — a no-op there.
    // Everything is guarded: a missing bridge or bad JSON never
    // breaks boot.
    // v1.36 (#32): reconcile the local user with the native copy
    // instead of trusting one blindly. The native copy carries the
    // device id and a save time (savedAt). If the local user exists
    // and the native copy names a DIFFERENT user (username or id),
    // ignore the native copy — it is stale (e.g. A signed in on
    // bundled, B on live) — and overwrite native with the local user
    // immediately, so a later boot on another origin cannot resurrect
    // the wrong account. If the native copy is missing, re-save the
    // local user there (self-heal for #31: saveSession uses apply(),
    // so a kill before the flush could lose the native write while
    // localStorage still has the user).
    var nativeUser = null;
    try {
      if (typeof window !== 'undefined' && window.JM && typeof window.JM.getSession === 'function') {
        var sj = window.JM.getSession();
        if (sj) {
          var parsed = JSON.parse(sj);
          if (parsed && typeof parsed === 'object' && parsed.username) nativeUser = parsed;
        }
      }
    } catch (e) { nativeUser = null; }
    if (!this.data.user && nativeUser) {
      this.data.user = nativeUser;
      if (nativeUser.deviceId) this.data.deviceId = nativeUser.deviceId;
      this.save();
    } else if (this.data.user) {
      var localUser = this.data.user;
      var nativeDiffers = !nativeUser ||
        (nativeUser.username && nativeUser.username !== localUser.username) ||
        (nativeUser.id && localUser.id && nativeUser.id !== localUser.id);
      if (nativeDiffers) {
        try {
          if (typeof window !== 'undefined' && window.JM && typeof window.JM.saveSession === 'function') {
            var copy = {};
            Object.keys(localUser).forEach(function (k) { copy[k] = localUser[k]; });
            if (this.data.deviceId) copy.deviceId = this.data.deviceId;
            copy.savedAt = Date.now();
            window.JM.saveSession(JSON.stringify(copy));
          }
        } catch (e2) {}
      } else if (nativeUser.deviceId && !this.data.deviceId) {
        this.data.deviceId = nativeUser.deviceId;
        this.save();
      }
      // The local user object can carry a device id from an older
      // native save — seed the deviceId key from it too.
      if (!this.data.deviceId && localUser.deviceId) this.data.deviceId = localUser.deviceId;
    }
    // Stream C: autoplay defaults to the autoQueue setting (ON unless the
    // user turned Auto-Queue off) — but only when no explicit autoplay
    // choice was ever saved, so a saved choice is never overwritten.
    if (!saved || !('autoplay' in saved)) this.data.autoplay = this.data.autoQueue !== false;
  }
  // Returns true on success, false on failure. Storage-full is handled,
  // not swallowed: history (the biggest prunable chunk) is cut to 100
  // and the write retried once; if it still fails, an event fires so
  // the app can tell the user instead of silently losing every change.
  // Favorites and playlists are never pruned.
  Store.prototype.save = function () {
    var r = this._writeStore();
    if (r === true) return true;
    if (r === 'quota') {
      try { this.data.history = (this.data.history || []).slice(0, 100); } catch (e) {}
      if (this._writeStore() === true) return true;
    }
    if (!this._saveFailed) {
      this._saveFailed = true;
      try { window.dispatchEvent(new CustomEvent('jm-save-failed')); } catch (e2) {}
    }
    return false;
  };
  // One write attempt: primary + backup. Returns true, 'quota', or false.
  Store.prototype._writeStore = function () {
    // jm-v233: Admin and the regular web app share one origin and one
    // store. Each instance holds the whole store in memory, so a
    // stale instance saving anything used to write its old user
    // (with a rotated-out refresh token) back over the live session
    // the other app had just refreshed — Admin then reported
    // "sign-in expired". Before writing, adopt the stored user if
    // its session copy is newer than ours.
    try {
      var curRaw = localStorage.getItem(KEY);
      if (curRaw) {
        var cur = JSON.parse(curRaw);
        var curUser = cur && cur.user;
        var myUser = this.data.user;
        if (curUser && myUser && curUser.username === myUser.username &&
            (curUser.sessionSavedAt || 0) > (myUser.sessionSavedAt || 0)) {
          this.data.user = curUser;
        }
      }
    } catch (e) {}
    var json;
    try { json = JSON.stringify(this.data); } catch (e) { return false; }
    try {
      localStorage.setItem(KEY, json);
      try { localStorage.setItem(BAK_KEY, json); } catch (e2) {}
      this._saveFailed = false;
      return true;
    } catch (e) {
      var q = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
      return q ? 'quota' : false;
    }
  };
  Store.prototype.get = function (k) { return this.data[k]; };
  Store.prototype.set = function (k, v) { this.data[k] = v; this.save(); };

  // --- favorites ---
  Store.prototype.isFav = function (id) { return !!this.data.favorites[id]; };
  Store.prototype.toggleFav = function (id) {
    // v1.35 (#14): keep a tombstone for an unfavorite — without one the
    // server still holds the song and the next merge resurrects it.
    // Favoriting again clears the tombstone.
    this.data.favoritesRemoved = this.data.favoritesRemoved || {};
    if (this.data.favorites[id]) { delete this.data.favorites[id]; this.data.favoritesRemoved[id] = true; }
    else { this.data.favorites[id] = true; delete this.data.favoritesRemoved[id]; }
    this.save(); return !!this.data.favorites[id];
  };

  // --- song ratings (thumbs up / down) — train the mixes ---
  // 'up' boosts the song's artist/genre in future mixes; 'down' hides
  // the song from every mix. Editable later on the Taste page (another
  // stream reads this key — this store only keeps it).
  Store.prototype.getRating = function (id) {
    return (this.data.songRatings || {})[id] || '';
  };
  Store.prototype.rateSong = function (id, rating) {
    if (!id) return '';
    this.data.songRatings = this.data.songRatings || {};
    if (rating === 'up' || rating === 'down') this.data.songRatings[id] = rating;
    else delete this.data.songRatings[id];
    this.save(); return this.data.songRatings[id] || '';
  };

  // --- playlists (unlimited) ---
  Store.prototype.createPlaylist = function (name) {
    var p = { id: newPlaylistId(), name: name || 'New playlist', songs: [], created: Date.now() };
    this.data.playlists.push(p); this.save(); return p;
  };
  Store.prototype.renamePlaylist = function (id, name) {
    var p = this.playlist(id); if (p) { p.name = name; this.save(); }
  };
  Store.prototype.deletePlaylist = function (id) {
    this.data.playlists = this.data.playlists.filter(function (p) { return p.id !== id; });
    this.save();
  };
  Store.prototype.playlist = function (id) {
    return this.data.playlists.filter(function (p) { return p.id === id; })[0] || null;
  };
  Store.prototype.addToPlaylist = function (id, videoId) {
    var p = this.playlist(id);
    if (p && p.songs.indexOf(videoId) === -1) { p.songs.push(videoId); this.save(); }
  };
  Store.prototype.removeFromPlaylist = function (id, videoId) {
    var p = this.playlist(id);
    if (p) { p.songs = p.songs.filter(function (s) { return s !== videoId; }); this.save(); }
  };
  Store.prototype.exportPlaylists = function () {
    return JSON.stringify({ app: 'Jewish Music', version: 1, exported: new Date().toISOString(), playlists: this.data.playlists }, null, 2);
  };
  Store.prototype.importPlaylists = function (json) {
    var d = JSON.parse(json);
    var list = d.playlists || d;
    if (!Array.isArray(list)) throw new Error('bad file');
    var added = 0;
    list.forEach(function (p) {
      if (!p || !p.name) return;
      var np = { id: newPlaylistId(), name: p.name, songs: (p.songs || []).filter(Boolean), created: Date.now() };
      this.data.playlists.push(np); added++;
    }.bind(this));
    this.save(); return added;
  };

  // --- downloads (offline) ---
  // v1.16: the store's downloads map used to be read-only — nothing ever
  // wrote to it, so the Downloads screen always said "No downloads yet".
  // The native download-done event now calls markDownloaded.
  Store.prototype.isDownloaded = function (id) { return !!this.data.downloads[id]; };
  Store.prototype.markDownloaded = function (id, size) {
    this.data.downloads[id] = { size: size || 0, date: Date.now() };
    this.save();
  };
  Store.prototype.removeDownload = function (id) {
    delete this.data.downloads[id]; this.save();
  };

  // jm-v204: the EFFECTIVE Acapella Only — the manual switch, OR the
  // automatic Sefirat HaOmer / Three Weeks mode when it is on and those
  // dates are on (HebrewCal, no library). The manual switch still works
  // and turning it on always turns the filter on; turning the automatic
  // mode off in Settings stops the date-based part.
  Store.prototype.acapellaEffective = function () {
    // jm-v227: an explicit No Acapella choice wins over the automatic
    // Sefira mode — it never forces Acapella Only on.
    if (this.data.noAcapella) return false;
    if (this.data.acapellaOnly) return true;
    if (this.data.autoSefira === false) return false;
    try {
      return !!(window.HebrewCal && HebrewCal.inSefiraOrThreeWeeks(new Date()));
    } catch (e) { return false; }
  };

  // jm-v227: No Acapella is a manual switch only — no automatic mode.
  Store.prototype.noAcapellaEffective = function () {
    return !!this.data.noAcapella;
  };

  // --- history / Smart Mixes ---
  Store.prototype.recordPlay = function (videoId, finished) {
    // Stream G: Private session — when ON, listening is NOT recorded in
    // history, so it cannot affect mixes, stats or recommendations.
    if (this.data.privateSession) return;
    this.data.history.unshift({ videoId: videoId, at: Date.now(), finished: !!finished });
    if (this.data.history.length > 500) this.data.history.length = 500;
    this.save();
    // v1.35 (#16): history used to never reach the server on its own —
    // only an unrelated edit triggered a push. Tell the app a play was
    // recorded so it can sync (debounced, like every other change).
    try { if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new CustomEvent('jm-history')); } catch (e) {}
  };
  // Smart Mixes: learn from plays/finishes/skips/favorites; ALWAYS respect the
  // women's-voices filter. Returns [{id,title,sub,songs:[videoId],emoji}].
  Store.prototype.smartMixes = function (catalog) {
    var self = this, mixes = [];
    var vf = this.data.voiceFilter, hidden = this.data.hiddenSongs,
        hiddenArtists = this.data.hiddenArtists;
    function vis(list) {
      return list.filter(function (s) {
        if (!s) return false;
        // Same rule as the catalog: 'f' AND 'mixed' (duets) carry women's voices.
        if (vf === 'hide-women' && (s.sex === 'f' || s.sex === 'mixed')) return false;
        if (hidden[s.videoId]) return false;
        // Stream G: banned artists/songs never reach a mix, a listen the
        // user took out of their taste never counts, and a song they
        // thumbed down (songRatings, owned by Stream D — read only) is
        // kept out of mixes too.
        var bans = self.data.tasteBans || {};
        if (bans[s.videoId] || bans[s.artistId]) return false;
        if ((self.data.excludedFromTaste || {})[s.videoId]) return false;
        var ratings = self.data.songRatings || {};
        if (ratings[s.videoId] === 'down') return false;
        // v1.16: hidden singers must not resurface in mixes either.
        if (hiddenArtists) {
          var an = String(s.artist || '').toLowerCase();
          if (hiddenArtists[an]) return false;
          var parts = an.split(/\s*&\s*|\s+and\s+|,\s*/);
          for (var i = 0; i < parts.length; i++) {
            if (parts[i] && hiddenArtists[parts[i].trim()]) return false;
          }
        }
        // v1.16: Sefira Acapella Only applies to mixes too.
        // Stream D: STRICT per-song title match (the catalog's rule) —
        // the old genre check let non-acapella songs from acapella
        // artists through and hid acapella songs from other artists.
        // jm-v204: the effective value includes the automatic Sefira /
        // Three Weeks mode, not just the manual switch.
        if (self.acapellaEffective()) {
          var at = ((s.title || '') + ' ' + (s.album || '') + ' ' + (s.search || '')).toLowerCase();
          if (!/\b(acapella|acappella|a cappella|vocal|vocals|vocally)\b/.test(at)) return false;
        }
        return true;
      });
    }
    // --- Stream D: thumbs-up boost + discovery helpers ---
    // A thumbs up boosts the song's artist (+2) and genre (+1) in the
    // mixes below. A thumbs down already removed the song in vis().
    var ratingsD = self.data.songRatings || {};
    var upArtists = {}, upGenres = {};
    Object.keys(ratingsD).forEach(function (id) {
      if (ratingsD[id] !== 'up') return;
      var rs = catalog.songById(id); if (!rs) return;
      upArtists[rs.artistId] = true;
      var rg = (catalog.byId[rs.artistId] || {}).g; if (rg) upGenres[rg] = true;
    });
    function scoreUp(s) {
      return (upArtists[s.artistId] ? 2 : 0) + (upGenres[(catalog.byId[s.artistId] || {}).g] ? 1 : 0);
    }
    // Shuffle, then float liked artists/genres to the front — but cap
    // the boost at 8 songs: one liked artist with a big catalog would
    // otherwise take over the whole mix.
    function capBoost(list) {
      // list is already in its desired order (shuffled, or seeded for
      // Discover Weekly) — just move at most 8 liked songs to the front,
      // keeping the rest of the order untouched.
      var head = [], rest = [], n = 0;
      list.forEach(function (s) {
        if (scoreUp(s) > 0 && n < 8) { head.push(s); n++; } else rest.push(s);
      });
      return head.concat(rest);
    }
    // Shuffle, then lead with at most 8 liked songs (liked artist or
    // genre). NOTE: no score sort — sorting the whole list by score let
    // one liked artist with a big catalog take over the entire mix, and
    // plain shuffling diluted the boost to nothing in a big pool.
    function boostUp(list) {
      var liked = [], rest = [];
      list.forEach(function (s) { (scoreUp(s) > 0 ? liked : rest).push(s); });
      var head = shuffle(liked).slice(0, 8);
      var headIds = {};
      head.forEach(function (s) { headIds[s.videoId] = 1; });
      var tail = shuffle(rest.concat(liked.filter(function (s) { return !headIds[s.videoId]; })));
      return head.concat(tail);
    }
    function uniqSongs(list) {
      var seen = {}, out = [];
      list.forEach(function (s) { if (s && !seen[s.videoId]) { seen[s.videoId] = 1; out.push(s); } });
      return out;
    }
    // ISO week key, e.g. "2026-W49": Discover Weekly is seeded from it,
    // so the mix is stable all week and refreshes when the week changes
    // — no stored state needed.
    function weekKey(d) {
      d = d || new Date();
      var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
      var day = (t.getUTCDay() + 6) % 7; // Mon=0
      t.setUTCDate(t.getUTCDate() - day + 3); // Thursday of this week
      var first = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
      var fday = (first.getUTCDay() + 6) % 7;
      first.setUTCDate(first.getUTCDate() - fday + 3);
      var week = 1 + Math.round((t - first) / (7 * 24 * 3600 * 1000));
      return t.getUTCFullYear() + '-W' + (week < 10 ? '0' + week : week);
    }
    // Deterministic order from a seed string: same seed + same songs =
    // same order, so Discover Weekly does not reshuffle on every render.
    function seededOrder(list, seed) {
      function h(str) { var x = 2166136261; for (var i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }
      return list.slice().sort(function (a, b) { return h(seed + a.videoId) - h(seed + b.videoId); });
    }
    var favIds = Object.keys(this.data.favorites);
    var favSongs = vis(favIds.map(function (id) { return catalog.songById(id); }).filter(Boolean));
    if (favSongs.length) mixes.push({ id: 'mix-fav', title: 'Your Favorites Mix', sub: favSongs.length + ' songs you loved', emoji: '♪', songs: shuffle(favSongs.slice()).map(function (s) { return s.videoId; }), pool: favSongs.map(function (s) { return s.videoId; }) });
    // v1.15: "More 8th Day" is a REAL mix, not a blank card — 8th Day's own
    // songs first, filled up with the most-played artist's songs. It used
    // to exist only when there was play history, and its card showed no art.
    var eighth = null;
    catalog.artists.forEach(function (a) {
      if (!eighth && (a.n || '').toLowerCase() === '8th day') eighth = a;
    });
    if (eighth) {
      var eSongs = vis(catalog.artistSongs(eighth.id));
      // Most-played artist (from history) fills the mix up to 20.
      var counts = {};
      this.data.history.forEach(function (h) {
        if ((self.data.excludedFromTaste || {})[h.videoId]) return;
        var s = catalog.songById(h.videoId); if (!s) return;
        counts[s.artistId] = (counts[s.artistId] || 0) + 1;
      });
      var topArtist = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
      if (topArtist && topArtist !== eighth.id) {
        vis(catalog.artistSongs(topArtist)).forEach(function (s) {
          if (eSongs.length < 20 && eSongs.indexOf(s) === -1) eSongs.push(s);
        });
      }
      if (eSongs.length) mixes.push({ id: 'mix-8thday', title: 'More 8th Day', sub: 'Because you listen to 8th Day', emoji: '♪', songs: shuffle(eSongs.slice()).slice(0, 20).map(function (s) { return s.videoId; }), pool: eSongs.map(function (s) { return s.videoId; }) });
    }
    // v1.15: "New & Fresh" is the newest songs by year, newest first
    // (it used to be shuffled, and it ignored the voice filter).
    var latest = catalog.latestReleases(20, vf, hidden, this.data.hiddenArtists)
      // Stream D: latestReleases bypasses vis(), so thumbed-down songs
      // must be filtered out here too.
      .filter(function (s) { return (self.data.songRatings || {})[s.videoId] !== 'down'; });
    if (latest.length) mixes.push({ id: 'mix-new', title: 'New & Fresh', sub: 'The latest releases', emoji: '✦', songs: latest.map(function (s) { return s.videoId; }) });
    // Genre mix from history
    var genres = {};
    this.data.history.forEach(function (h) {
      if ((self.data.excludedFromTaste || {})[h.videoId]) return;
      var s = catalog.songById(h.videoId); if (!s) return;
      var g = (catalog.byId[s.artistId] || {}).g || 'Other';
      genres[g] = (genres[g] || 0) + 1;
    });
    var topGenre = Object.keys(genres).sort(function (a, b) { return genres[b] - genres[a]; })[0];
    if (topGenre) {
      var gs = vis(catalog.songs.filter(function (s) { return ((catalog.byId[s.artistId] || {}).g || 'Other') === topGenre; }));
      if (gs.length > 5) mixes.push({ id: 'mix-genre', title: topGenre + ' Mix', sub: 'Songs in the style you play most', emoji: '♫', songs: shuffle(boostUp(gs).slice(0, 60)).map(function (s) { return s.videoId; }), pool: gs.map(function (s) { return s.videoId; }) });
    }
    // --- Stream D: Discovery mixes ---
    // One visible pool for all of them: vis() already applied the
    // women's-voices filter, hidden songs/artists, thumbs down and
    // Acapella Only (STRICT), and uniqSongs drops duet duplicates.
    var allVis = uniqSongs(vis(catalog.songs));
    // 13. Discover Weekly: songs he has NEVER played (not in history),
    // 30 of them, seeded by the ISO week — stable all week, fresh the
    // next week. Liked artists/genres float to the front.
    var wk = weekKey();
    var played = {};
    this.data.history.forEach(function (hh) { played[hh.videoId] = true; });
    var unplayed = allVis.filter(function (s) { return !played[s.videoId]; });
    if (unplayed.length) {
      var dw = capBoost(seededOrder(unplayed, 'discover-weekly:' + wk));
      mixes.push({ id: 'mix-discover-weekly', title: 'Discover Weekly', sub: 'Songs you haven\'t heard yet • ' + wk, emoji: '✦', songs: dw.slice(0, 30).map(function (s) { return s.videoId; }), pool: unplayed.map(function (s) { return s.videoId; }) });
    }
    // 14. New Releases: songs from the CURRENT year. The catalog carries
    // a real year per song (field[6]) — no proxy needed. (The older
    // "New & Fresh" mix is newest-first from 2024+; this one is this
    // year's songs only, shuffled.) Falls back to the last two years
    // if this year ever has nothing visible.
    var thisYear = new Date().getFullYear();
    var fresh = allVis.filter(function (s) { return s.year === thisYear; });
    var freshLabel = String(thisYear);
    if (!fresh.length) {
      fresh = allVis.filter(function (s) { return s.year >= thisYear - 1; });
      freshLabel = (thisYear - 1) + '–' + thisYear;
    }
    if (fresh.length) {
      mixes.push({ id: 'mix-new-releases', title: 'New Releases', sub: 'Fresh songs from ' + freshLabel, emoji: '✦', songs: shuffle(fresh.slice()).slice(0, 40).map(function (s) { return s.videoId; }), pool: fresh.map(function (s) { return s.videoId; }) });
    }
    // 15. Mood & activity mixes. Signal: the catalog genre (Chill,
    // Chazzanut, Bands, Chasidish, English, Israeli) plus title/album
    // keywords — the keywords let singers in the Women genre join a
    // mood when the song itself fits (e.g. a freilach song in Party).
    // A mood with fewer than 3 visible songs is skipped, never shown
    // near-empty (with Acapella Only on, some moods have almost nothing).
    var MOODS = [
      { id: 'mood-workout', title: 'Workout', genres: ['Bands', 'Chasidish'], kw: /freilach|freilich|dance|simcha|hora|party|lechaim/, sub: 'High-energy songs to move to' },
      { id: 'mood-relax', title: 'Relax', genres: ['Chill', 'Chazzanut'], kw: /relax|calm|lullaby|peaceful|soothing|slow/, sub: 'Slow it down' },
      { id: 'mood-focus', title: 'Focus', genres: ['Chazzanut', 'Chill'], kw: /nigun|niggun|meditat|focus|study/, sub: 'Calm songs to concentrate to' },
      { id: 'mood-sleep', title: 'Sleep', genres: ['Chill', 'Chazzanut'], kw: /lullaby|sleep|good night|layla|dream|shema/, minDur: 180, sub: 'Gentle songs for bedtime' },
      { id: 'mood-commute', title: 'Commute', genres: ['English', 'Israeli'], kw: /road|drive|journey|travel|on the road/, sub: 'Sing along on the way' },
      { id: 'mood-party', title: 'Party', genres: ['Bands'], kw: /freilach|freilich|simcha|chasunah|chassunah|dance|wedding|chuppah|party|hora/, sub: 'Freilach songs for a simcha' },
      { id: 'mood-dj', title: 'DJ & Remixes', genres: [], artists: ['Shmili Landau'], kw: /remix|\bdj\b|d\.j\.|mashup|electro|house mix|club mix/, sub: 'DJ and remix style, like Shmili Landau' }
    ];
    MOODS.forEach(function (mo) {
      var pool = allVis.filter(function (s) {
        var g = (catalog.byId[s.artistId] || {}).g;
        var hay = ((s.title || '') + ' ' + (s.album || '')).toLowerCase();
        // jm-v237: a named artist joins the mood even when the song title
        // does not say remix/DJ (Shmili Landau: only 2 of his 36 songs
        // matched the keywords, his PUMP '26 / FreiLand tracks did not).
        var byArtist = mo.artists && mo.artists.indexOf(s.artist) !== -1;
        if (!byArtist && mo.genres.indexOf(g) === -1 && !mo.kw.test(hay)) return false;
        if (mo.minDur && s.duration < mo.minDur) return false;
        return true;
      });
      if (pool.length < 3) return;
      var picked;
      if (mo.artists) {
        // Guarantee the named artist is actually heard in the 30 shown,
        // not lost in a ~370-song keyword pool.
        var own = shuffle(pool.filter(function (s) { return mo.artists.indexOf(s.artist) !== -1; }));
        var rest = pool.filter(function (s) { return mo.artists.indexOf(s.artist) === -1; });
        picked = own.slice(0, 10).concat(boostUp(rest)).slice(0, 30);
      } else {
        picked = boostUp(pool).slice(0, 30);
      }
      // jm-v238: picked order shuffled too — liked/Shmili songs used to
      // sit at the front every time, so Shuffle/Play reheard them first.
      mixes.push({ id: mo.id, title: mo.title, sub: mo.sub, emoji: '♪', songs: shuffle(picked).map(function (s) { return s.videoId; }), pool: pool.map(function (s) { return s.videoId; }) });
    });
    // jm-v204: occasion mixes (Kosher Music's "Kosher Music Choice").
    // Same pool rule as the moods (genre or title keywords), but the
    // pick is SEEDED BY THE WEEK — a new selection every week, stable
    // all week (Discover Weekly's weekKey, no stored state).
    var OCCASIONS = [
      { id: 'occ-shabbat', title: 'Shabbat', genres: ['Chazzanut', 'Chill'], kw: /shabbos|shabbat|zemirot|zmirot|zmiros|lecha dodi|sholom aleichem|kiddush|shabbos kodesh/, sub: 'Calm songs for Shabbos' },
      { id: 'occ-simcha', title: 'Simcha', genres: ['Bands', 'Chasidish'], kw: /simcha|freilach|freilich|chasunah|chassunah|wedding|chuppah|mazel tov|hora|dance|lechaim/, sub: 'Freilach songs for a simcha' },
      { id: 'occ-kumzitz', title: 'Kumzitz', genres: ['Chazzanut', 'Chill'], kw: /kumzitz|kumzits|nigun|niggun|campf|sing along|shira|around the table/, sub: 'Sing along around the table' }
    ];
    OCCASIONS.forEach(function (oc) {
      var pool = allVis.filter(function (s) {
        var g = (catalog.byId[s.artistId] || {}).g;
        var hay = ((s.title || '') + ' ' + (s.album || '')).toLowerCase();
        return oc.genres.indexOf(g) !== -1 || oc.kw.test(hay);
      });
      if (pool.length < 3) return;
      mixes.push({ id: oc.id, title: oc.title, sub: oc.sub, emoji: '♪', songs: seededOrder(pool, oc.id + ':' + wk).slice(0, 30).map(function (s) { return s.videoId; }), pool: pool.map(function (s) { return s.videoId; }) });
    });
    // jm-v204: holiday mode — when a holiday is on (Chanukah, Purim,
    // Pesach, Sukkot, from the Hebrew calendar), its songs get a mix.
    // It appears in Smart Mixes only while the holiday lasts, FIRST
    // in the row (jm-v214: it was buried after the occasion mixes,
    // so he could not see it on Chanukah).
    try {
      var hol = (typeof window !== 'undefined' && window.HebrewCal) ? HebrewCal.holiday(new Date()) : null;
      if (hol) {
        var hpool = allVis.filter(function (s) {
          var hay = ((s.title || '') + ' ' + (s.album || '')).toLowerCase();
          return hol.kw.test(hay);
        });
        if (hpool.length >= 3) mixes.unshift({ id: 'mix-holiday-' + hol.key, title: hol.title, sub: hol.sub, emoji: '✦', songs: seededOrder(hpool, 'holiday:' + hol.key + ':' + wk).slice(0, 30).map(function (s) { return s.videoId; }), pool: hpool.map(function (s) { return s.videoId; }) });
      }
    } catch (e) {}
    // Fallback when there is no history yet: a starter mix from the whole catalog.
    if (!mixes.length) {
      var all = vis(catalog.songs);
      mixes.push({ id: 'mix-start', title: 'Your Mix', sub: 'Play some songs and mixes will learn your taste', emoji: '♪', songs: shuffle(all.slice()).slice(0, 50).map(function (s) { return s.videoId; }), pool: all.map(function (s) { return s.videoId; }) });
    }
    return mixes;
  };

  // jm-v238: fresh crypto randomness on every call, no seed.
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j;
      if (window.crypto && crypto.getRandomValues) { var u = new Uint32Array(1); crypto.getRandomValues(u); j = u[0] % (i + 1); }
      else j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  window.JMStore = Store;
})();
