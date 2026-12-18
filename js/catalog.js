/* Jewish Music — catalog. Loads bundled music.json + women.json + lyrics.json,
   builds indexes, albums, search. Pure data logic (no DOM), so it can be
   unit-tested in node.
   Song record: [videoId, title, durationSec, searchText, "", albumOrTitle, year]
   Album rule (verified): field[5] is the ALBUM name. field[5]==title (or empty)
   => single. Otherwise the song belongs to that album. */
(function () {
  'use strict';
  var LIVE_DATA_BASE = 'https://jewish-music.github.io/jewish-music/data/';
  var DATA_PATHS = ['data/', '../data/', '/data/', LIVE_DATA_BASE];

  // Shape check for a live payload before it is accepted: a bad or
  // truncated live file must fall back to the bundled copy, never
  // brick the app.
  function validData(rel, data) {
    if (rel === 'music.json' || rel === 'women.json') {
      return !!data && typeof data === 'object' &&
        Array.isArray(data.artists) && data.artists.length > 0;
    }
    if (rel === 'real-videos.json') return Array.isArray(data);
    if (rel === 'lyrics.json') {
      return !!data && typeof data === 'object' && !Array.isArray(data);
    }
    return data != null;
  }

  // jm-v229: live data FIRST, so catalog updates published to the
  // website reach APK users with no reinstall (the bundled copy used
  // to win, so phone users never saw website data updates). Bounded
  // by a ~4s timeout: a slow or offline network falls back to the
  // bundled copy below instead of holding the app open. cache:
  // 'no-cache' revalidates past GitHub Pages' max-age=600.
  function fetchLiveJSON(rel) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    var ctrl = null;
    var opts = { cache: 'no-cache' };
    try {
      if (typeof AbortController !== 'undefined') {
        ctrl = new AbortController();
        opts.signal = ctrl.signal;
      }
    } catch (e) { ctrl = null; }
    var timer = null;
    var timeout = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
        reject(new Error('live data timeout'));
      }, 4000);
    });
    var req = fetch(LIVE_DATA_BASE + rel, opts).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (data) {
      if (!validData(rel, data)) throw new Error('bad live ' + rel);
      return data;
    });
    return Promise.race([req, timeout]).then(function (data) {
      clearTimeout(timer);
      return data;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function fetchJSON(rel) {
    try {
      return fetchLiveJSON(rel).catch(function () {
        return fetchBundledOrChain(rel);
      });
    } catch (e) {
      return fetchBundledOrChain(rel);
    }
  }

  function fetchBundledOrChain(rel) {
    // In the Android app, read bundled data through the native bridge:
    // fetch() from a file:///android_asset/ page to a file:// URL does NOT
    // work reliably in WebView — even with setAllowFileAccessFromFileURLs
    // and setAllowUniversalAccessFromFileURLs the catalog still failed with
    // "Failed to fetch" on the phone (v1.4/v1.5/v1.6). The bridge reads the
    // same file straight from assets/www/data/. If the bridge is absent
    // (web apps, tests) or returns nothing, fall through to the fetch chain
    // below, which is what the web apps use over http(s).
    try {
      if (typeof window !== 'undefined' && window.JM &&
          typeof window.JM.getAssetText === 'function') {
        var text = window.JM.getAssetText('data/' + rel);
        if (text) return Promise.resolve(JSON.parse(text));
      }
    } catch (e) { /* fall through to fetch */ }
    // Try each base in order; first success wins.
    var chain = Promise.reject();
    DATA_PATHS.forEach(function (base) {
      chain = chain.catch(function () {
        return fetch(base + rel).then(function (r) {
          if (!r.ok) throw new Error(r.status);
          return r.json();
        });
      });
    });
    return chain;
  }

  // Genre overrides (his taps on the reassignment checklist): artistId ->
  // genre. Loaded from Supabase at boot; {} when offline or the table
  // does not exist yet. An explicit genre pick wins over EVERYTHING
  // (raw label, keywords) — it is his word for where that singer belongs.
  var GENRE_OVERRIDES = {};
  function fetchGenreOverrides() {
    try {
      var cfg = (typeof window !== 'undefined' && window.JM_CONFIG) || {};
      var base = cfg.BACKEND_URL || '', key = cfg.SUPABASE_ANON_KEY || '';
      if (!base || !key) return Promise.resolve({});
      return fetch(base + '/rest/v1/genre_overrides?select=artist_id,genre', {
        headers: { 'apikey': key, 'Authorization': 'Bearer ' + key }
      }).then(function (r) {
        if (!r.ok) return {};
        return r.json().then(function (rows) {
          var m = {};
          (rows || []).forEach(function (row) { if (row.artist_id && row.genre) m[row.artist_id] = row.genre; });
          return m;
        });
      }).catch(function () { return {}; });
    } catch (e) { return Promise.resolve({}); }
  }

  function songObj(artist, s) {
    return {
      id: s[0], videoId: s[0], title: s[1], duration: s[2] || 0,
      search: s[3] || '', album: (s[5] && s[5] !== s[1]) ? s[5] : '',
      isSingle: !(s[5] && s[5] !== s[1]),
      year: s[6] || 0, artistId: artist.id, artist: artist.n,
      artistHebrew: artist.h || '', sex: artist.sex || 'm',
      thumb: 'https://i.ytimg.com/vi/' + s[0] + '/hqdefault.jpg'
    };
  }

  // --- genres (v1.15) ---
  // The Home screen shows 8 genre chips, but the catalog's artist `g`
  // field holds style labels (Hasidic / American / Israeli / Choirs ...)
  // that match NONE of those chips — so every genre was empty ("No songs
  // in this genre yet"). Every artist is mapped to one of the 8 chips at
  // load time (the data files are NOT edited): the chip itself when `g`
  // already is one, else name/album/song keywords, else the `g` style,
  // else Chasidish (the most common genre) so NO genre is ever empty.
  var GENRE_CHIPS = ['Chasidish', 'English', 'Israeli', 'Bands', 'Chill', 'Women', 'Kids', 'Chazzanut', 'Acapella', 'Choirs'];
  function genreFromText(t) {
    t = (t || '').toLowerCase();
    if (/\b(kids|children)\b/.test(t)) return 'Kids';
    if (/\b(chazzan|chazan|cantor|chazzanut)\b/.test(t)) return 'Chazzanut';
    if (/\b(chasunah|chasuna|chassunah|wedding|chuppah|freilach)\b/.test(t)) return 'Bands';
    if (/\b(israeli|israel|hebrew)\b/.test(t)) return 'Israeli';
    if (/\b(chill|relax|acoustic|calm|soothing)\b/.test(t)) return 'Chill';
    // NO nigun check here: 'nigun' appears in almost every Hasidic
    // artist's songs, and mapping it to Chasidish let it override the
    // explicit Bands -> Bands and Sephardi -> Israeli style labels
    // below (Hamenagnim, Pharaoh's Daughter and four Sephardi singers
    // landed in Chasidish). Artists with no other signal fall through
    // to the Chasidish default in assignGenre anyway.
    return null;
  }
  function assignGenre(a) {
    // Explicit genre pick wins over everything: his tap on the
    // reassignment checklist for this singer. It is his word for
    // where that singer belongs.
    var gov = GENRE_OVERRIDES[a.id];
    if (gov && GENRE_CHIPS.indexOf(gov) !== -1) return gov;
    // RULE (his call): Women always stay in Women. The Women check is
    // first (after an explicit override) and no later rule overrides
    // it — a woman singer never moves into Bands, Choirs, Acapella or
    // any other genre, even if her name or style matches one. MIXED
    // (men's + women's voices together, sex 'mixed') always belongs
    // in Women too — a mixed duet or group is never split out into
    // the men's genre or the band/choir genre.
    // Women: the women.json singers (sex 'f', plus the 'mixed' duets)
    // get their own genre, so they are all in one place instead of
    // scattered across the language and style genres.
    if (a.sex === 'f' || a.sex === 'mixed') return 'Women';
    // Acapella is an ARTIST property, not a song property: only the
    // artist name / hint makes an artist an acapella artist. A song
    // title like "(Acapella Version)" must NOT reclassify a whole band
    // (8th Day) as acapella — that let ALL their songs through the
    // Acapella Only filter. Acapella is checked here, on the name only,
    // and is NOT in genreFromText below. Choirs are NOT acapella-only
    // (they sing with music too), so they get their own genre instead
    // of being forced into Acapella.
    var nameHay = ((a.n || '') + ' ' + (a.h || '')).toLowerCase();
    if (/\b(acapella|acappella|a cappella|vocal)\b/.test(nameHay)) return 'Acapella';
    if (/\bchoir\b/.test(nameHay)) return 'Choirs';
    if (a.g === 'Choirs') return 'Choirs';
    // Bands (his call): every band goes to the Bands genre — the old
    // Chasunah genre was renamed to Bands. A band is any artist whose
    // data style is Bands or whose name says band/orchestra. Women
    // bands never reach here: the Women check above returns first.
    if (a.g === 'Bands') return 'Bands';
    if (/\b(band|orchestra)\b/.test(nameHay)) return 'Bands';
    var hay = (a.n || '') + ' ' + (a.h || '');
    (a.songs || []).forEach(function (s) { hay += ' ' + (s[5] || '') + ' ' + (s[1] || ''); });
    // The data labels the English-language singers 'American'; the
    // genre is called 'English' now.
    if (a.g === 'American') return 'English';
    if (a.g && GENRE_CHIPS.indexOf(a.g) !== -1) return a.g;
    var g = genreFromText(hay);
    if (g) return g;
    if (a.g === 'Sephardi') return 'Israeli';
    return 'Chasidish';
  }

  function Catalog() {
    this.artists = [];       // all artists (men + women), sorted by name
    this.byId = {};
    this.songs = [];         // flat song list
    this.lyrics = {};        // videoId -> plain text
    this.lyricsLoaded = false;   // lyrics.json (5 MB) loads lazily — see ensureLyrics
    this.lyricsPromise = null;
    this._overridesPromise = null;  // genre overrides load lazily — see ensureGenreOverrides
    this.albums = [];        // {key, artistId, artist, name, year, songs[], cover}
    this.albumsByArtist = {};
    this.loaded = false;
  }

  // Lyrics (5 MB) are NOT loaded here: Home, search and playback do not
  // need them, and waiting for them is what kept the "Loading songs…"
  // screen up for seconds on every open. They load in the background
  // after Home renders (ensureLyrics), and the Lyrics screen waits for
  // them if they are still loading.
  // jm-v165: the Supabase genre-overrides fetch is ALSO out of boot now
  // (it was the one network call in the Promise.all, and a slow network
  // held the whole app behind it). The catalog loads with the default
  // genre rules; the overrides are applied a moment later by
  // ensureGenreOverrides, with a re-render.
  // v1.31 (jm-v171): real-videos.json — the videoIds verified (2026-12-01)
  // as real videos: the song's title is in the artist's YouTube Music
  // Videos section AND its uploader is not a "- Topic" channel (Topic
  // channels are auto-generated audio with a still picture). The Videos
  // tab shows ONLY these. To add one: check the artist's Videos list on
  // YouTube Music and the uploader via oEmbed, then append the videoId.
  // jm-v232: stale-while-revalidate. Home used to render empty
  // sections for ~3s while the live catalog (3.7 MB, no-cache)
  // downloaded. Now the bundled/cached copy loads first and resolves
  // immediately; the live copy is fetched in the background and, if
  // it differs, swapped in with an onRefresh callback so the UI
  // re-renders with fresh data. Freshness (jm-v229) is kept; the
  // blank flash is not.
  Catalog.prototype._signature = function (men, women, realVideos) {
    function cnt(d) {
      var n = 0, songs = 0;
      ((d && d.artists) || []).forEach(function (a) { n++; songs += (a.songs || []).length; });
      return n + '/' + songs;
    }
    return cnt(men) + '|' + cnt(women) + '|' + ((realVideos || []).length);
  };

  Catalog.prototype._ingest = function (men, women, realVideos) {
    var self = this;
    this.realVideos = new Set(realVideos || []);
    this.artists = (men.artists || []).concat(women.artists || []);
    this.artists.sort(function (a, b) { return (a.n || '').localeCompare(b.n || ''); });
    var DEFAULT_AVATAR_IDS = { 'abierotenberg': 1, 'akapella': 1, 'moshelang': 1, '8thday': 1 };
    this.artists.forEach(function (a) {
      if (!a.thumb || DEFAULT_AVATAR_IDS[a.id]) {
        var vid = a.av || ((a.songs && a.songs[0]) ? a.songs[0][0] : '');
        if (vid) a.thumb = 'https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg';
      }
    });
    this.byId = {};
    this.songs = [];
    this.artists.forEach(function (a) {
      self.byId[a.id] = a;
      a.g = assignGenre(a);
      (a.songs || []).forEach(function (s) { self.songs.push(songObj(a, s)); });
    });
    this._visKey = null; this._visCache = null;
    this._vidsKey = null; this._vidsCache = null;
    this._buildAlbums();
    this.loaded = true;
    return this;
  };

  Catalog.prototype.load = function () {
    var self = this;
    function bundled(rel, fallback) {
      return fetchBundledOrChain(rel).catch(function () { return fallback; });
    }
    function live(rel, fallback) {
      return fetchLiveJSON(rel).catch(function () { return fallback; });
    }
    return Promise.all([
      bundled('music.json', { artists: [] }),
      bundled('women.json', { artists: [] }),
      bundled('real-videos.json', [])
    ]).then(function (res) {
      var men = res[0], women = res[1];
      if ((men.artists || []).length || (women.artists || []).length) {
        var sig = self._signature(men, women, res[2]);
        self._ingest(men, women, res[2]);
        // Background live refresh: swap in only if it differs.
        Promise.all([
          live('music.json', null),
          live('women.json', null),
          live('real-videos.json', null)
        ]).then(function (lr) {
          if (!lr[0] && !lr[1]) return;
          var lmen = lr[0] || men, lwomen = lr[1] || women, lrv = lr[2] || res[2];
          if (self._signature(lmen, lwomen, lrv) === sig) return;
          var keepLyrics = self.lyrics, keepAdmin = self.adminLyrics;
          self._ingest(lmen, lwomen, lrv);
          self.lyrics = keepLyrics; self.adminLyrics = keepAdmin;
          if (typeof self.onRefresh === 'function') {
            try { self.onRefresh(); } catch (e) {}
          }
        }).catch(function () {});
        return self;
      }
      // No bundled copy (fresh web, no cache): live is the only source.
      return Promise.all([
        live('music.json', { artists: [] }),
        live('women.json', { artists: [] }),
        live('real-videos.json', [])
      ]).then(function (lr) {
        if (!(lr[0].artists || []).length && !(lr[1].artists || []).length) {
          throw new Error('Could not load the music catalog');
        }
        return self._ingest(lr[0], lr[1], lr[2]);
      });
    });
  };

  // Load lyrics.json (5 MB) in the background, once. Resolves to the
  // lyrics map. Safe to call any time: a second call returns the same
  // in-flight (or finished) promise. Admin lyric edits merged at boot
  // already sit in this.lyrics — they are overlaid on top of the fresh
  // bundled lyrics so they are never lost by the load.
  Catalog.prototype.ensureLyrics = function () {
    var self = this;
    if (this.lyricsLoaded) return Promise.resolve(this.lyrics);
    if (this.lyricsPromise) return this.lyricsPromise;
    this.lyricsPromise = fetchJSON('lyrics.json').then(function (ly) {
      var fresh = ly || {};
      Object.keys(self.lyrics).forEach(function (k) { fresh[k] = self.lyrics[k]; });
      self.lyrics = fresh;
      self.lyricsLoaded = true;
      return self.lyrics;
    }).catch(function () {
      self.lyricsLoaded = true;
      return self.lyrics;
    });
    return this.lyricsPromise;
  };

  // Genre overrides (his hand-picked singer -> genre moves) live in
  // Supabase, so fetching them is a NETWORK call — and it used to sit
  // in the boot Promise.all, holding the whole app behind a slow
  // network. It loads after the catalog now: the genres start on the
  // default rules, the overrides are applied a moment later
  // (re-assigning each artist's genre), and the caller re-renders.
  Catalog.prototype.ensureGenreOverrides = function () {
    var self = this;
    if (this._overridesPromise) return this._overridesPromise;
    this._overridesPromise = fetchGenreOverrides().then(function (ov) {
      GENRE_OVERRIDES = ov || {};
      self.artists.forEach(function (a) { a.g = assignGenre(a); });
      return true;
    }).catch(function () { return false; });
    return this._overridesPromise;
  };

  Catalog.prototype._buildAlbums = function () {
    var map = {}, self = this;
    this.songs.forEach(function (s) {
      if (s.isSingle) return;
      var key = s.artistId + '::' + s.album;
      if (!map[key]) {
        var a = self.byId[s.artistId];
        map[key] = { key: key, artistId: s.artistId, artist: s.artist,
          artistThumb: a ? a.thumb : '', name: s.album, year: 0, songs: [], cover: '' };
      }
      var al = map[key];
      al.songs.push(s);
      if (s.year && (!al.year || s.year > al.year)) al.year = s.year;
    });
    this.albums = Object.keys(map).map(function (k) { return map[k]; });
    this.albums.forEach(function (al) {
      al.songs.sort(function (a, b) { return (a.title || '').localeCompare(b.title || ''); });
      al.cover = al.songs[0] ? al.songs[0].thumb : (al.artistThumb || '');
      al.count = al.songs.length;
    });
    // Newest first (by year, then name).
    this.albums.sort(function (a, b) { return (b.year - a.year) || a.name.localeCompare(b.name); });
    this.albumsByArtist = {};
    this.albums.forEach(function (al) {
      (self.albumsByArtist[al.artistId] = self.albumsByArtist[al.artistId] || []).push(al);
    });
  };

  Catalog.prototype.artistAlbums = function (artistId) {
    var self = this;
    return (this.albumsByArtist[artistId] || []).filter(function (al) {
      return al.songs.some(function (s) { return self._passesAcapella(s); });
    });
  };
  // Albums with at least one visible song (acapella filter applies).
  Catalog.prototype.visibleAlbums = function () {
    var self = this;
    return this.albums.filter(function (al) {
      return al.songs.some(function (s) { return self._passesAcapella(s); });
    });
  };
  Catalog.prototype.artistSingles = function (artistId) {
    return this.songs.filter(function (s) {
      return s.artistId === artistId && s.isSingle && this._passesAcapella(s);
    }, this);
  };
  Catalog.prototype.artistSongs = function (artistId) {
    return this.songs.filter(function (s) {
      return s.artistId === artistId && this._passesAcapella(s);
    }, this);
  };
  // v1.16: Sefira "Acapella Only" — when on, only vocal-only songs pass.
  // STRICT (his call 2026-11-27): a song is acapella only if its OWN
  // title/album says so (e.g. "Lo Yonum (Acapella Version)"). The artist
  // genre is NOT used — a choir artist's unmarked songs may still have
  // instruments, and "whatever says acapella, that's what it is".
  Catalog.prototype.acapellaOnly = false;
  // jm-v227: No Acapella — when on, vocal/acapella tracks are hidden
  // (only songs with instruments pass). Off (both flags false) shows
  // everything. Same strict per-song title match as Acapella Only.
  Catalog.prototype.noAcapella = false;
  Catalog.prototype._passesAcapella = function (s) {
    var t = ((s.title || '') + ' ' + (s.album || '') + ' ' + (s.search || '')).toLowerCase();
    // "vocal" alone missed "Vocals" and "Vocally" — songs marked
    // "(Vocals Only)", "(Vocals)" or "(Vocally)" were hidden when
    // Acapella Only was on even though they ARE vocal-only. His rule:
    // any song marked vocal-only or acapella stays on, whatever genre
    // its artist is in. The artist genre is still NOT used here.
    var isAcap = /\b(acapella|acappella|a cappella|vocal|vocals|vocally)\b/.test(t);
    if (this.noAcapella) return !isAcap;
    if (!this.acapellaOnly) return true;
    return isAcap;
  };
  Catalog.prototype.songById = function (videoId) {
    for (var i = 0; i < this.songs.length; i++) if (this.songs[i].videoId === videoId) return this.songs[i];
    return null;
  };
  // Women's-voices filter: women.json holds 68 'f' artists and 10 'mixed'
  // artists (duets / mixed groups — they DO contain women's voices), so the
  // filter hides both when it is on. Flagged in NOTES.md as a decision to confirm.
  function hasWomensVoice(sex) { return sex === 'f' || sex === 'mixed'; }
  // hiddenSingers: map of lower-cased singer names the admin hid globally.
  // A duet / group name ("Chaya Kogan & Ishay Ribo") is hidden when ANY of
  // its singers is hidden — otherwise the hidden singer's voice still plays.
  function isHiddenSinger(name, hiddenSingers) {
    if (!hiddenSingers || !name) return false;
    var full = String(name).toLowerCase();
    if (hiddenSingers[full]) return true;
    var parts = full.split(/\s*&\s*|\s+and\s+|,\s*/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && hiddenSingers[parts[i].trim()]) return true;
    }
    return false;
  }
  Catalog.prototype.visibleArtists = function (voiceFilter, hiddenSingers) {
    // voiceFilter: 'all' | 'hide-women' (women's voices filter ON hides women)
    var self = this;
    return this.artists.filter(function (a) {
      if (voiceFilter === 'hide-women' && hasWomensVoice(a.sex)) return false;
      if (isHiddenSinger(a.n, hiddenSingers)) return false;
      // Acapella Only (STRICT): show the artist only if at least one of
      // their songs SAYS acapella in its title/album. Raw song arrays:
      // [videoId, title, dur, search, ?, album, year].
      if (self.acapellaOnly) {
        var hasAcap = (a.songs || []).some(function (s) {
          var t = ((s[1] || '') + ' ' + (s[5] || '') + ' ' + (s[3] || '')).toLowerCase();
          return /\b(acapella|acappella|a cappella|vocal|vocals|vocally)\b/.test(t);
        });
        if (!hasAcap) return false;
      }
      return true;
    });
  };
  // jm-v193: visibleSongs filters the whole 29k catalog on EVERY list
  // navigation, which made going into screens slow. The inputs change
  // rarely (voice filter, acapella, hidden lists), so cache the result
  // and return a copy (callers sort it in place — a copy keeps the
  // cache intact). The cache is cleared whenever the catalog reloads.
  Catalog.prototype._visKey = null;
  Catalog.prototype._visCache = null;
  function _visFingerprint(obj) {
    if (!obj) return '';
    var keys = Object.keys(obj);
    if (!keys.length) return '';
    keys.sort();
    return keys.join(',');
  }
  Catalog.prototype.visibleSongs = function (voiceFilter, hiddenIds, hiddenSingers) {
    var self = this;
    var key = (voiceFilter || '') + '|' + (this.acapellaOnly ? '1' : '0') + (this.noAcapella ? 'H' : '') + '|' + _visFingerprint(hiddenIds) + '|' + _visFingerprint(hiddenSingers);
    if (this._visKey === key && this._visCache) return this._visCache.slice();
    // Dedupe by videoId: the same song can be listed under two artists
    // (a duet, or the same song in music.json and women.json), which put
    // it in this.songs twice and doubled it in genre Songs lists.
    var seen = {};
    var out = this.songs.filter(function (s) {
      if (voiceFilter === 'hide-women' && hasWomensVoice(s.sex)) return false;
      if (hiddenIds && hiddenIds[s.videoId]) return false;
      if (isHiddenSinger(s.artist, hiddenSingers)) return false;
      if (!self._passesAcapella(s)) return false;
      if (seen[s.videoId]) return false;
      seen[s.videoId] = true;
      return true;
    });
    this._visKey = key;
    this._visCache = out;
    return out.slice();
  };
  // jm-v194: the Home screen and the Videos tab both filter the whole
  // catalog for real videos and sort 29k songs by year on EVERY render
  // — that is what made going back home (and opening Videos) slow.
  // Cache the sorted list; same key as visibleSongs, cleared on reload.
  Catalog.prototype._vidsKey = null;
  Catalog.prototype._vidsCache = null;
  Catalog.prototype.visibleVideosSorted = function (voiceFilter, hiddenIds, hiddenSingers) {
    var key = (voiceFilter || '') + '|' + (this.acapellaOnly ? '1' : '0') + (this.noAcapella ? 'H' : '') + '|' + _visFingerprint(hiddenIds) + '|' + _visFingerprint(hiddenSingers);
    if (this._vidsKey === key && this._vidsCache) return this._vidsCache;
    var self = this;
    var out = this.visibleSongs(voiceFilter, hiddenIds, hiddenSingers).filter(function (s) { return self.realVideos.has(s.videoId); });
    out.sort(function (a, b) { return (b.year || 0) - (a.year || 0); });
    this._vidsKey = key;
    this._vidsCache = out;
    return out;
  };
  Catalog.prototype.latestReleases = function (n, voiceFilter, hiddenIds, hiddenSingers) {
    // jm-v172: all years, newest first (no 2024 cutoff) — old songs stay in the list.
    var list = this.visibleSongs(voiceFilter, hiddenIds, hiddenSingers);
    list.sort(function (a, b) { return (b.year - a.year) || (a.artist + a.title).localeCompare(b.artist + b.title); });
    return list.slice(0, n || 30);
  };
  Catalog.prototype.search = function (q, voiceFilter, hiddenIds, hiddenSingers) {
    q = (q || '').trim().toLowerCase();
    if (!q) return [];
    var out = [];
    var self = this;
    this.songs.forEach(function (s) {
      if (voiceFilter === 'hide-women' && hasWomensVoice(s.sex)) return;
      if (hiddenIds && hiddenIds[s.videoId]) return;
      if (isHiddenSinger(s.artist, hiddenSingers)) return;
      if (!self._passesAcapella(s)) return;
      var hay = (s.title + ' ' + s.search + ' ' + s.artist + ' ' + s.artistHebrew + ' ' + s.album).toLowerCase();
      if (hay.indexOf(q) !== -1) out.push(s);
    });
    // Title matches first, then artist, then album.
    out.sort(function (a, b) {
      var as = a.title.toLowerCase().indexOf(q) === 0 ? 0 : (a.title.toLowerCase().indexOf(q) !== -1 ? 1 : 2);
      var bs = b.title.toLowerCase().indexOf(q) === 0 ? 0 : (b.title.toLowerCase().indexOf(q) !== -1 ? 1 : 2);
      return as - bs;
    });
    return out.slice(0, 100);
  };
  // Stream E — search lyrics: songs whose bundled lyrics contain the
  // typed line. catalog.lyrics is videoId -> plain text, or a timed
  // dict {"t": [[ms, "line"], ...]} (659 entries); admin lyrics edits
  // are merged into the same map at boot, so they are searched too.
  // Same filters as song search: women's-voices filter, hidden songs /
  // singers, and Acapella Only (STRICT per-song title match). Returns
  // [{song, line}] with the matching lyric line for the snippet, max 10.
  // The lower-cased lyrics are cached (3,678 entries) and rebuilt when
  // the lyrics map changes size (admin edits merged in later).
  Catalog.prototype.searchLyrics = function (q, voiceFilter, hiddenIds, hiddenSingers) {
    q = (q || '').trim().toLowerCase();
    if (!q || q.length < 3) return [];
    var self = this;
    var keys = Object.keys(this.lyrics || {});
    if (!this._lyricsLow || this._lyricsLowCount !== keys.length) {
      this._lyricsLow = {};
      keys.forEach(function (vid) {
        var entry = self.lyrics[vid], text = '';
        if (typeof entry === 'string') text = entry;
        else if (entry && Array.isArray(entry.t)) {
          text = entry.t.map(function (pair) { return String(pair[1] == null ? '' : pair[1]); }).join('\n');
        }
        if (text) self._lyricsLow[vid] = { low: text.toLowerCase(), text: text };
      });
      this._lyricsLowCount = keys.length;
    }
    var out = [];
    keys.forEach(function (vid) {
      if (out.length >= 10) return;
      var cached = self._lyricsLow[vid];
      if (!cached) return;
      var at = cached.low.indexOf(q);
      if (at === -1) return;
      var song = self.songById(vid);
      if (!song) return;
      if (voiceFilter === 'hide-women' && hasWomensVoice(song.sex)) return;
      if (hiddenIds && hiddenIds[vid]) return;
      if (isHiddenSinger(song.artist, hiddenSingers)) return;
      if (!self._passesAcapella(song)) return;
      var lineStart = cached.text.lastIndexOf('\n', at) + 1;
      var lineEnd = cached.text.indexOf('\n', at);
      if (lineEnd === -1) lineEnd = cached.text.length;
      out.push({ song: song, line: cached.text.slice(lineStart, lineEnd).trim() });
    });
    return out;
  };
  // Merge admin-added songs (from the backend overlay) into the catalog.
  // Rows: {videoId, title, singer, album, kind}. The singer is resolved to an
  // existing artist by name when possible; otherwise a synthetic artist entry
  // is created so the singer page and albums work for it too.
  Catalog.prototype.addOverlaySongs = function (rows) {
    var self = this, added = 0;
    (rows || []).forEach(function (r) {
      if (!r || !r.videoId || self.songById(r.videoId)) return;
      var singer = (r.singer || '').trim() || 'Unknown singer';
      var artist = null;
      self.artists.forEach(function (a) {
        if (!artist && (a.n || '').toLowerCase() === singer.toLowerCase()) artist = a;
      });
      if (!artist) {
        artist = {
          id: 'ov_' + singer.toLowerCase().replace(/[^a-z0-9]+/g, ''),
          n: singer, h: '', g: '', sex: 'm',
          thumb: 'https://i.ytimg.com/vi/' + r.videoId + '/mqdefault.jpg',
          alt: singer, av: r.videoId, songs: []
        };
        artist.g = assignGenre(artist);
        self.artists.push(artist);
        self.byId[artist.id] = artist;
        self.artists.sort(function (a, b) { return (a.n || '').localeCompare(b.n || ''); });
      }
      var album = r.album || '';
      self.songs.push({
        id: r.videoId, videoId: r.videoId, title: r.title || 'Untitled', duration: 0,
        search: '', album: album, isSingle: !album, year: 0,
        artistId: artist.id, artist: artist.n, artistHebrew: artist.h || '',
        sex: artist.sex || 'm',
        thumb: 'https://i.ytimg.com/vi/' + r.videoId + '/hqdefault.jpg',
        kind: r.kind || 'song'
      });
      added++;
    });
    if (added) self._buildAlbums();
    return added;
  };

  window.JMCatalog = Catalog;
})();
