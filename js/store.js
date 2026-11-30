/* Jewish Music — local store: settings, favorites, playlists, history,
   Smart Mixes, PIN lock. localStorage-backed; syncs to backend when signed in. */
(function () {
  'use strict';
  var KEY = 'jm-store-v1';

  var DEFAULTS = {
    theme: 'gold',                 // v1.24: 'gold' (Dark Gold) | 'oled' (Pure Black) | 'midnight'
    voiceFilter: 'all',            // 'all' | 'hide-women'  (women's voices filter)
    blockVideos: false,
    pin: '',                        // 4-digit PIN; empty = no PIN lock
    pinLockVideos: false,           // PIN required to change block-videos
    pinLockVoices: false,           // PIN required to change women's filter
    eqEnabled: false, eqPreset: 'Flat', eqBands: [0, 0, 0, 0, 0],
    volumeLeveling: false, crossfade: 0, gapless: true,
    audioQualityWifi: 'high', audioQualityMobile: 'medium',
    dataSaver: false, offlineOnly: false, wifiOnlyDownloads: false,
    acapellaOnly: false, autoQueue: true, keepAwake: false,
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
    playlists: [],                  // {id, name, songs:[videoId], created}
    downloads: {},                  // videoId -> {size, date}
    history: [],                    // {videoId, at, finished}
    recentSearches: [],             // recent search queries, most recent first (max 8)
    hiddenSongs: {}, hiddenArtists: {},
    curated: [],                    // admin curated playlists (from backend overlay)
    banner: '',                     // admin announcement banner (from overlay)
    user: null,                     // {username, token, isAdmin}
    activity: []                    // local activity log (admin view mirrors backend)
  };

  function Store() {
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        Object.keys(saved).forEach(function (k) { this.data[k] = saved[k]; }.bind(this));
      }
    } catch (e) { /* private mode etc. — run in memory */ }
  }
  Store.prototype.save = function () {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) {}
  };
  Store.prototype.get = function (k) { return this.data[k]; };
  Store.prototype.set = function (k, v) { this.data[k] = v; this.save(); };

  // --- favorites ---
  Store.prototype.isFav = function (id) { return !!this.data.favorites[id]; };
  Store.prototype.toggleFav = function (id) {
    if (this.data.favorites[id]) delete this.data.favorites[id];
    else this.data.favorites[id] = true;
    this.save(); return !!this.data.favorites[id];
  };

  // --- playlists (unlimited) ---
  Store.prototype.createPlaylist = function (name) {
    var p = { id: 'pl_' + Date.now().toString(36), name: name || 'New playlist', songs: [], created: Date.now() };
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
      var np = { id: 'pl_' + Date.now().toString(36) + added, name: p.name, songs: (p.songs || []).filter(Boolean), created: Date.now() };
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

  // --- history / Smart Mixes ---
  Store.prototype.recordPlay = function (videoId, finished) {
    this.data.history.unshift({ videoId: videoId, at: Date.now(), finished: !!finished });
    if (this.data.history.length > 500) this.data.history.length = 500;
    this.save();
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
        if (self.data.acapellaOnly &&
            ((catalog.byId[s.artistId] || {}).g || '') !== 'Acapella') return false;
        return true;
      });
    }
    var favIds = Object.keys(this.data.favorites);
    var favSongs = vis(favIds.map(function (id) { return catalog.songById(id); }).filter(Boolean));
    if (favSongs.length) mixes.push({ id: 'mix-fav', title: 'Your Favorites Mix', sub: favSongs.length + ' songs you loved', emoji: '♪', songs: shuffle(favSongs.slice()).map(function (s) { return s.videoId; }) });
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
        var s = catalog.songById(h.videoId); if (!s) return;
        counts[s.artistId] = (counts[s.artistId] || 0) + 1;
      });
      var topArtist = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
      if (topArtist && topArtist !== eighth.id) {
        vis(catalog.artistSongs(topArtist)).forEach(function (s) {
          if (eSongs.length < 20 && eSongs.indexOf(s) === -1) eSongs.push(s);
        });
      }
      if (eSongs.length) mixes.push({ id: 'mix-8thday', title: 'More 8th Day', sub: 'Because you listen to 8th Day', emoji: '♪', songs: shuffle(eSongs).slice(0, 20).map(function (s) { return s.videoId; }) });
    }
    // v1.15: "New & Fresh" is the newest songs by year, newest first
    // (it used to be shuffled, and it ignored the voice filter).
    var latest = catalog.latestReleases(20, vf, hidden, this.data.hiddenArtists);
    if (latest.length) mixes.push({ id: 'mix-new', title: 'New & Fresh', sub: 'The latest releases', emoji: '✦', songs: latest.map(function (s) { return s.videoId; }) });
    // Genre mix from history
    var genres = {};
    this.data.history.forEach(function (h) {
      var s = catalog.songById(h.videoId); if (!s) return;
      var g = (catalog.byId[s.artistId] || {}).g || 'Other';
      genres[g] = (genres[g] || 0) + 1;
    });
    var topGenre = Object.keys(genres).sort(function (a, b) { return genres[b] - genres[a]; })[0];
    if (topGenre) {
      var gs = vis(catalog.songs.filter(function (s) { return ((catalog.byId[s.artistId] || {}).g || 'Other') === topGenre; }));
      if (gs.length > 5) mixes.push({ id: 'mix-genre', title: topGenre + ' Mix', sub: 'Songs in the style you play most', emoji: '♫', songs: shuffle(gs).slice(0, 60).map(function (s) { return s.videoId; }) });
    }
    // Fallback when there is no history yet: a starter mix from the whole catalog.
    if (!mixes.length) {
      var all = vis(catalog.songs);
      mixes.push({ id: 'mix-start', title: 'Your Mix', sub: 'Play some songs and mixes will learn your taste', emoji: '♪', songs: shuffle(all).slice(0, 50).map(function (s) { return s.videoId; }) });
    }
    return mixes;
  };

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  window.JMStore = Store;
})();
