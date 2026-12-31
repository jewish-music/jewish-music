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
  // jm-v246: timeout was 4s — music.json is ~3.7 MB, and on an iPhone
  // (cellular + JSON parse) the live fetch was aborted before it
  // finished, every boot, so the stale cached catalog (29,118 songs)
  // won forever and Check now could never fix it. 30s for the
  // background swap, longer for an explicit refresh. opts.bust adds a
  // query stamp: iOS Safari largely ignores fetch cache modes, a
  // changed URL is the only reliable way past its HTTP cache and the
  // service worker's stale-while-revalidate data cache.
  function fetchLiveJSON(rel, fopts) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    fopts = fopts || {};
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
      }, fopts.timeout || 30000);
    });
    var req = fetch(LIVE_DATA_BASE + rel + (fopts.bust ? '?t=' + Date.now() : ''), opts).then(function (r) {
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

  /* ---------- Hebrew/English transliteration-tolerant search ----------
     Every token (query or haystack) is folded to two forms:
       norm — transliterated/folded spelling with vowels kept
              (חיים -> "him", Chaim -> "haim", Shwekey -> "sbekei")
       skel — consonant skeleton, vowels and weak letters (ו י ה א ע,
              Latin vowels/y/h) dropped, so the two spellings above
              both become "Hm" / "sbk" and match each other.
     Ambiguous letters are merged into one symbol: ח/כ/ch/kh -> H,
     ש/sh/ס -> s, צ/tz/ts -> C, ט/ת/th -> t, ב/v/w -> b, פ/p/ph -> f,
     ק/q/ck/c/k -> k, ג -> g, ד -> d, ז -> z, ל -> l, מ -> m, נ -> n,
     ר -> r, ה/h -> h (weak), ו -> W (weak, b or a vowel), י -> Y
     (weak, y or i), א/ע -> A (silent-ish). Nikud is stripped and
     final letters (ך ם ן ף ץ) become their regular forms first.
     A few skeleton variants are kept per token (weak ו kept as b,
     weak h dropped) and the query side generates a few more
     (k<->H, h->H, b dropped) so e.g. Cohen finds כהן and David
     finds דוד. Matching tiers: exact raw phrase > norm equal >
     norm prefix > skeleton equal > norm substring > skeleton
     prefix. Every tier is on from the first letters typed (prefix
     from 1 letter, substring/skeleton from 2, substring needing a folded
     length of 2 so "sh"/"ch" stay prefix searches) and there is no
     edit-distance fuzzy tier, so adding letters only ever narrows
     the result set — a longer query never surfaces songs a shorter
     one hid (jm-v241; misspellings still match via the skeleton).
     Multi-token queries are AND: every token must match somewhere
     in the song (title/artist/album/search text). */
  var HEB_FINAL = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
  var HEB_SYMBOL = {
    'א': 'A', 'ב': 'b', 'ג': 'g', 'ד': 'd', 'ה': 'h', 'ו': 'W', 'ז': 'z',
    'ח': 'H', 'ט': 't', 'י': 'Y', 'כ': 'H', 'ל': 'l', 'מ': 'm', 'נ': 'n',
    'ס': 's', 'ע': 'A', 'פ': 'f', 'צ': 'C', 'ק': 'k', 'ר': 'r', 'ש': 's', 'ת': 't'
  };
  function stripSearchMarks(s) {
    s = String(s == null ? '' : s).toLowerCase();
    if (!/[^\x00-\x7f]/.test(s)) return s; // plain ASCII fast path
    // Nikud / cantillation marks, then Latin accents (é -> e).
    if (/[\u0591-\u05c7\u05da\u05dd\u05df\u05e3\u05e5]/.test(s)) {
      s = s.replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4-\u05c7]/g, '');
      s = s.replace(/[ךםןףץ]/g, function (c) { return HEB_FINAL[c]; });
    }
    if (s.normalize && /[\u00c0-\u024f]/.test(s)) {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    return s;
  }
  function searchTokens(text) {
    return stripSearchMarks(text).split(/[^a-z0-9\u05d0-\u05ea]+/).filter(Boolean);
  }
  // One raw token -> symbol string (see table above).
  function tokenSymbols(tok) {
    var out = '', i = 0;
    while (i < tok.length) {
      var c = tok.charAt(i);
      if (HEB_SYMBOL[c]) { out += HEB_SYMBOL[c]; i++; continue; }
      var three = tok.substr(i, 3), two = tok.substr(i, 2);
      if (three === 'sch' || three === 'tsh') { out += three === 'sch' ? 's' : 'C'; i += 3; continue; }
      if (two === 'sh') { out += 's'; i += 2; continue; }
      if (two === 'ch' || two === 'kh') { out += 'H'; i += 2; continue; }
      if (two === 'tz' || two === 'ts') { out += 'C'; i += 2; continue; }
      if (two === 'ph') { out += 'f'; i += 2; continue; }
      if (two === 'th') { out += 't'; i += 2; continue; }
      if (two === 'ck') { out += 'k'; i += 2; continue; }
      if (two === 'qu') { out += 'k'; i += 2; continue; }
      if (c === 'y') {
        // y is a consonant at the start or before a vowel (Yaakov,
        // Eliyahu), a vowel elsewhere (Shwekey, Mordechai's -ai).
        var nxt = tok.charAt(i + 1);
        out += (i === 0 || (nxt && 'aeiou'.indexOf(nxt) !== -1)) ? 'Y' : 'i';
      } else if (c === 'v' || c === 'w') out += 'b';
      else if (c === 'p') out += 'f';
      else if (c === 'c' || c === 'q') out += 'k';
      else if (c === 'j') out += 'Y';
      else if (c === 'x') out += 'ks';
      else out += c; // vowels, h, and plain consonants pass through
      i++;
    }
    return out;
  }
  function collapseRepeats(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) if (s.charAt(i) !== out.charAt(out.length - 1)) out += s.charAt(i);
    return out;
  }
  function normFromSymbols(sym) {
    var out = '';
    for (var i = 0; i < sym.length; i++) {
      var c = sym.charAt(i);
      if (c === 'H') out += 'h';
      else if (c === 'C') out += 'ts';
      else if (c === 'W') out += 'b';
      else if (c === 'Y') out += i === 0 ? 'y' : 'i';
      else if (c === 'A') out += 'a';
      else out += c;
    }
    return collapseRepeats(out);
  }
  function skelFromSymbols(sym, keepW, dropH) {
    var out = '';
    for (var i = 0; i < sym.length; i++) {
      var c = sym.charAt(i);
      if ('aeiouA'.indexOf(c) !== -1) continue;              // vowels + א/ע
      if (c === 'Y') {                                       // י / y
        var nxt = sym.charAt(i + 1);
        if (i === 0 || (nxt && 'aeiouhWA'.indexOf(nxt) !== -1)) out += 'y';
        continue;
      }
      if (c === 'W') { if (keepW || i === 0) out += 'b'; continue; } // ו
      if (c === 'h') { if (!dropH && i !== sym.length - 1) out += 'h'; continue; } // ה / h
      out += c;
    }
    return collapseRepeats(out);
  }
  var _tokenFormCache = {};
  function tokenForm(tok) {
    // Tokens from searchTokens are already stripped; this only catches
    // a raw token handed in directly (final letters, nikud, accents).
    if (/[\u0591-\u05c7\u05da\u05dd\u05df\u05e3\u05e5\u00c0-\u024f]/.test(tok)) tok = stripSearchMarks(tok);
    else tok = tok.toLowerCase();
    var hit = _tokenFormCache[tok];
    if (hit) return hit;
    var sym = tokenSymbols(tok);
    var norm = normFromSymbols(sym);
    var skels = [], seen = {};
    [[false, false, 0], [false, true, 2], [true, false, 2], [true, true, 4]].forEach(function (v) {
      var s = skelFromSymbols(sym, v[0], v[1]) || norm;
      if (s && !seen[s]) { seen[s] = 1; skels.push({ s: s, pen: v[2] }); }
    });
    var form = { raw: tok, norm: norm, skel: skels[0].s, skels: skels };
    _tokenFormCache[tok] = form;
    return form;
  }
  // Extra skeleton variants only the QUERY side needs (the haystack
  // index stays small): k<->H (Cohen/כהן, Klein/קליין), h->H
  // (Haim/חיים), b dropped (David/דוד), C<->s (צ heard as s).
  function querySkels(form) {
    var out = [], seen = {};
    function add(s, pen) {
      if (s && s.length >= 2 && !seen[s]) { seen[s] = 1; out.push({ s: s, pen: pen }); }
    }
    form.skels.forEach(function (v) {
      add(v.s, v.pen);
      add(v.s.replace(/k/g, 'H'), v.pen + 3);
      add(v.s.replace(/H/g, 'k'), v.pen + 3);
      add(v.s.replace(/h/g, 'H'), v.pen + 3);
      add(v.s.replace(/C/g, 's'), v.pen + 4);
      if (v.s.length > 2) add(collapseRepeats(v.s.replace(/b/g, '')), v.pen + 4);
    });
    return out;
  }
  // Edit distance exactly 1 (insert / delete / substitute), linear.
  function edit1(a, b) {
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1 || a === b) return false;
    var i = 0, j = 0, edits = 0;
    while (i < la && j < lb) {
      if (a.charAt(i) === b.charAt(j)) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
    }
    if (i < la || j < lb) edits++;
    return edits === 1;
  }
  // Score one query token against one haystack token form (0 = no match).
  function tokenMatchScore(qt, form) {
    if (!qt.norm || !form.norm) return 0;
    if (qt.norm === form.norm) return 100;
    if (form.norm.indexOf(qt.norm) === 0) return 70;
    var best = 0;
    if (qt.raw.length >= 2) {
      var qs = querySkels(qt);
      for (var i = 0; i < qs.length; i++) {
        for (var j = 0; j < form.skels.length; j++) {
          if (qs[i].s === form.skels[j].s) best = Math.max(best, 60 - qs[i].pen - form.skels[j].pen);
        }
      }
      if (qt.norm.length >= 2 && form.norm.indexOf(qt.norm) !== -1) best = Math.max(best, 45);
      if (qt.skel.length >= 2 && form.skel.length > qt.skel.length &&
          form.skel.indexOf(qt.skel) === 0) best = Math.max(best, 40);
    }
    return best;
  }
  // Query tokens, with 1-letter / "ft." filler dropped when other
  // tokens remain (so "Shwekey ft. ..." style queries still AND-match).
  function queryTokenForms(q) {
    var toks = searchTokens(q);
    if (toks.length > 1) {
      var kept = toks.filter(function (t) {
        return t.length > 1 && t !== 'ft' && t !== 'feat' && t !== 'featuring';
      });
      if (kept.length) toks = kept;
    }
    return toks.map(tokenForm);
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
    this._searchIdx = null; // folded search index rebuilds lazily
    this._searchIdxPartial = null;
    this._warmingSearchIdx = false;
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

  // jm-v246: explicit catalog refresh (Settings "Check now"). Fetches
  // the live data files cache-busted and swaps them in if they differ.
  // Before this, Check now on web only re-read the Supabase overlay and
  // toasted the same stale count — the catalog files were never
  // refetched. Rejects only when neither music nor women could load.
  Catalog.prototype.refreshLive = function () {
    var self = this;
    function live(rel) {
      return fetchLiveJSON(rel, { bust: true, timeout: 60000 }).catch(function () { return null; });
    }
    return Promise.all([live('music.json'), live('women.json'), live('real-videos.json')]).then(function (lr) {
      if (!lr[0] && !lr[1]) throw new Error('live catalog unreachable');
      var before = self.artists.length + '/' + self.songs.length;
      var keepLyrics = self.lyrics, keepAdmin = self.adminLyrics;
      // One file failing keeps its current half rather than wiping it:
      // rebuild that half from what is already ingested is not possible
      // losslessly, so only swap when both halves arrived; a partial
      // arrival still proves reachability and reports current counts.
      var changed = false;
      if (lr[0] && lr[1]) {
        var sig = self._signature(lr[0], lr[1], lr[2] || []);
        self._ingest(lr[0], lr[1], lr[2] || Array.from(self.realVideos || []));
        self.lyrics = keepLyrics; self.adminLyrics = keepAdmin;
        changed = (self.artists.length + '/' + self.songs.length) !== before;
        if (typeof self.onRefresh === 'function') {
          try { self.onRefresh(); } catch (e) {}
        }
      }
      return { songs: self.songs.length, artists: self.artists.length, changed: changed };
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
      // Folded lyrics-search sets build in background chunks, so a
      // lyrics search never pays for all 3,678 songs at once.
      try { self._warmLyricsFolded(); } catch (e) {}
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
  // Folded inverted index over all songs. Built lazily: warmSearchIndex
  // builds it in small background chunks after the catalog loads, and a
  // search that arrives before it is done finishes it synchronously.
  // norm/skel token -> postings [[songIndex, fieldWeight], ...] (flat
  // pairs); field weights make a title match outrank an artist match,
  // which outranks album/search text.
  Catalog.prototype._indexSomeSongs = function (limit) {
    var st = this._searchIdxPartial;
    if (!st) {
      st = this._searchIdxPartial = {
        next: 0, norm: {}, skel: {}, rawTitle: [], rawArtist: [], rawOther: []
      };
    }
    var end = Math.min(this.songs.length, st.next + limit);
    for (var idx = st.next; idx < end; idx++) {
      var s = this.songs[idx];
      st.rawTitle.push((s.title || '').toLowerCase());
      st.rawArtist.push(((s.artist || '') + ' ' + (s.artistHebrew || '')).toLowerCase());
      st.rawOther.push(((s.album || '') + ' ' + (s.search || '')).toLowerCase());
      // Raw token -> best field weight first (the search field repeats
      // the title/artist, so this dedupes most of the work).
      var rawBest = {};
      var fields = [[s.title, 8], [s.artist + ' ' + s.artistHebrew, 6], [s.album, 3], [s.search, 1]];
      for (var f = 0; f < fields.length; f++) {
        var toks = searchTokens(fields[f][0]);
        for (var t = 0; t < toks.length; t++) {
          if ((rawBest[toks[t]] || 0) < fields[f][1]) rawBest[toks[t]] = fields[f][1];
        }
      }
      // Postings are pushed per unique raw token; two raw tokens that
      // fold to the same form (chaim + חיים in one song) may post the
      // song twice — candidate scoring takes the max, so that is fine
      // and much cheaper than deduping folded forms per song.
      var rawKeys = Object.keys(rawBest);
      for (var r = 0; r < rawKeys.length; r++) {
        var form = tokenForm(rawKeys[r]), w = rawBest[rawKeys[r]];
        if (form.norm) {
          var na = st.norm[form.norm] || (st.norm[form.norm] = []);
          na.push(idx, w);
        }
        for (var v = 0; v < form.skels.length; v++) {
          var sk = form.skels[v];
          if (sk.s.length < 2) continue;
          var sa = st.skel[sk.s] || (st.skel[sk.s] = []);
          sa.push(idx, w - sk.pen * 0.1);
        }
      }
    }
    st.next = end;
    if (end >= this.songs.length) {
      this._searchIdx = {
        norm: st.norm, skel: st.skel,
        normKeys: Object.keys(st.norm), skelKeys: Object.keys(st.skel),
        rawTitle: st.rawTitle, rawArtist: st.rawArtist, rawOther: st.rawOther
      };
      this._searchIdxPartial = null;
    }
    return !!this._searchIdx;
  };
  Catalog.prototype._buildSearchIndex = function () {
    if (!this._searchIdx) this._indexSomeSongs(this.songs.length);
    return this._searchIdx;
  };
  // Build the search index in the background so the first keystroke in
  // Search does not pay for it. Safe to call repeatedly.
  Catalog.prototype.warmSearchIndex = function () {
    if (this._searchIdx || this._warmingSearchIdx || !this.songs.length) return;
    this._warmingSearchIdx = true;
    var self = this;
    (function step() {
      if (self._indexSomeSongs(1500)) { self._warmingSearchIdx = false; return; }
      setTimeout(step, 0);
    })();
  };
  // Candidates for ONE query token: Map songIndex -> best score.
  Catalog.prototype._tokenCandidates = function (idx, qt) {
    var cand = new Map();
    function addPostings(postings, base) {
      if (!postings) return;
      for (var i = 0; i < postings.length; i += 2) {
        var score = base + postings[i + 1];
        if ((cand.get(postings[i]) || 0) < score) cand.set(postings[i], score);
      }
    }
    addPostings(idx.norm[qt.norm], 100);
    if (qt.raw.length >= 2) {
      querySkels(qt).forEach(function (v) { addPostings(idx.skel[v.s], 60 - v.pen); });
    }
    // Vocabulary scans (folded vocab is ~20k keys — cheap per keystroke):
    // norm prefix from the first letter, substring from 2 letters, so
    // every match is already in at "sh" and typing more only narrows.
    var keys = idx.normKeys;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === qt.norm) continue;
      if (k.indexOf(qt.norm) === 0) addPostings(idx.norm[k], 70);
      else if (qt.raw.length >= 2 && qt.norm.length >= 2 && k.indexOf(qt.norm) !== -1) addPostings(idx.norm[k], 45);
    }
    // Skeleton prefix (still typing).
    if (qt.raw.length >= 2 && qt.skel.length >= 2) {
      var skeys = idx.skelKeys;
      for (var j = 0; j < skeys.length; j++) {
        var sk = skeys[j];
        if (sk.length > qt.skel.length && sk.indexOf(qt.skel) === 0) addPostings(idx.skel[sk], 40);
      }
    }
    return cand;
  };
  // Hebrew/English transliteration-tolerant search (see folding notes
  // above): "chaim" finds חיים and "חיים" finds Chaim, "shweki" finds
  // Shwekey. Exact raw phrase matches rank first, then title, then
  // artist. Multi-token = AND across title/artist/album/search text.
  // Returns ALL matches, best first — no hidden cap (jm-v241: the old
  // top-100 cap meant "sh" showed 100 of thousands and typing more
  // letters swapped in songs that were hidden, so results looked like
  // they grew). The UI pages the rendering and shows the true total.
  // Internal callers that only need the best few pass `limit`.
  Catalog.prototype.search = function (q, voiceFilter, hiddenIds, hiddenSingers, limit) {
    var rawQ = (q || '').trim().toLowerCase();
    if (!rawQ) return [];
    var qts = queryTokenForms(rawQ);
    if (!qts.length) return [];
    var idx = this._searchIdx || this._buildSearchIndex();
    var perToken = qts.map(function (qt) { return this._tokenCandidates(idx, qt); }, this);
    // Intersect starting from the smallest candidate set.
    perToken.sort(function (a, b) { return a.size - b.size; });
    var scored = [];
    var self = this;
    perToken[0].forEach(function (score, songIdx) {
      var total = score;
      for (var i = 1; i < perToken.length; i++) {
        var s2 = perToken[i].get(songIdx);
        if (!s2) return;
        total += s2;
      }
      var s = self.songs[songIdx];
      if (voiceFilter === 'hide-women' && hasWomensVoice(s.sex)) return;
      if (hiddenIds && hiddenIds[s.videoId]) return;
      if (isHiddenSinger(s.artist, hiddenSingers)) return;
      if (!self._passesAcapella(s)) return;
      // Exact phrase first: title, then artist, then album/search text.
      if (idx.rawTitle[songIdx].indexOf(rawQ) === 0) total += 1000;
      else if (idx.rawTitle[songIdx].indexOf(rawQ) !== -1) total += 900;
      else if (idx.rawArtist[songIdx].indexOf(rawQ) !== -1) total += 800;
      else if (idx.rawOther[songIdx].indexOf(rawQ) !== -1) total += 700;
      scored.push({ s: s, score: total, ord: songIdx });
    });
    scored.sort(function (a, b) { return (b.score - a.score) || (a.ord - b.ord); });
    if (limit && scored.length > limit) scored = scored.slice(0, limit);
    return scored.map(function (x) { return x.s; });
  };
  // Same folding for a plain text haystack (albums, in-list search):
  // true when every query token matches some token of the text.
  Catalog.prototype.matchesQuery = function (q, text) {
    var qts = queryTokenForms(q || '');
    if (!qts.length) return false;
    var forms = searchTokens(text).map(tokenForm);
    return qts.every(function (qt) {
      return forms.some(function (f) { return tokenMatchScore(qt, f) > 0; });
    });
  };
  // Ranked artist filter with the same folding (Singers page + the
  // Singers section of Search): "chaim" lists חיים singers, "חיים"
  // lists Chaim/Haim, a misspelling still finds the singer. Exact
  // name matches first; ties keep the incoming (alphabetical) order.
  Catalog.prototype.matchArtists = function (artists, q) {
    var rawQ = (q || '').trim().toLowerCase();
    if (!rawQ) return artists.slice();
    var qts = queryTokenForms(rawQ);
    if (!qts.length) return [];
    var scored = [];
    artists.forEach(function (a, ord) {
      var forms = searchTokens((a.n || '') + ' ' + (a.h || '')).map(tokenForm);
      var total = 0;
      for (var i = 0; i < qts.length; i++) {
        var best = 0;
        forms.forEach(function (f) { best = Math.max(best, tokenMatchScore(qts[i], f)); });
        if (!best) return;
        total += best;
      }
      var nameLow = ((a.n || '') + ' ' + (a.h || '')).toLowerCase();
      if (nameLow.indexOf(rawQ) === 0) total += 1000;
      else if (nameLow.indexOf(rawQ) !== -1) total += 900;
      scored.push({ a: a, score: total, ord: ord });
    });
    scored.sort(function (x, y) { return (y.score - x.score) || (x.ord - y.ord); });
    return scored.map(function (x) { return x.a; });
  };
  // Lower-cased lyrics cache (exact search), rebuilt when the lyrics
  // map changes size. The folded norm/skeleton token sets are added
  // per entry by _warmLyricsFolded in background chunks.
  Catalog.prototype._ensureLyricsLow = function (keys) {
    keys = keys || Object.keys(this.lyrics || {});
    if (this._lyricsLow && this._lyricsLowCount === keys.length) return;
    var self = this;
    this._lyricsLow = {};
    this._lyricsFoldedReady = false;
    this._lyricsFoldedNext = 0;
    keys.forEach(function (vid) {
      var entry = self.lyrics[vid], text = '';
      if (typeof entry === 'string') text = entry;
      else if (entry && Array.isArray(entry.t)) {
        text = entry.t.map(function (pair) { return String(pair[1] == null ? '' : pair[1]); }).join('\n');
      }
      if (text) self._lyricsLow[vid] = { low: text.toLowerCase(), text: text, norms: null, skels: null };
    });
    this._lyricsLowCount = keys.length;
    this._lyricsKeys = keys;
  };
  Catalog.prototype._warmLyricsFolded = function () {
    if (this._lyricsFoldedReady || this._warmingLyrics) return;
    this._ensureLyricsLow();
    this._warmingLyrics = true;
    var self = this;
    (function step() {
      var keys = self._lyricsKeys || [];
      var end = Math.min(keys.length, (self._lyricsFoldedNext || 0) + 250);
      for (var i = self._lyricsFoldedNext || 0; i < end; i++) {
        var cached = self._lyricsLow[keys[i]];
        if (!cached || cached.norms) continue;
        var norms = {}, skels = {}, seenTok = {};
        var toks = searchTokens(cached.text);
        for (var t = 0; t < toks.length; t++) {
          if (seenTok[toks[t]]) continue;
          seenTok[toks[t]] = 1;
          var form = tokenForm(toks[t]);
          if (form.norm) norms[form.norm] = 1;
          for (var v = 0; v < form.skels.length; v++) {
            if (form.skels[v].s.length >= 2) skels[form.skels[v].s] = 1;
          }
        }
        cached.norms = norms; cached.skels = skels;
      }
      self._lyricsFoldedNext = end;
      if (end >= keys.length) {
        self._lyricsFoldedReady = true;
        self._warmingLyrics = false;
        return;
      }
      setTimeout(step, 0);
    })();
  };
  // Stream E — search lyrics: songs whose bundled lyrics contain the
  // typed line. catalog.lyrics is videoId -> plain text, or a timed
  // dict {"t": [[ms, "line"], ...]} (659 entries); admin lyrics edits
  // are merged into the same map at boot, so they are searched too.
  // Same filters as song search: women's-voices filter, hidden songs /
  // singers, and Acapella Only (STRICT per-song title match). Returns
  // [{song, line}] with the matching lyric line for the snippet, ALL
  // matches (jm-v241, was capped at 10 and off under 3 letters, so
  // lyrics results also appeared/grew as letters were added). Folded
  // hits carry _cached instead of a line; lyricsLineFor() builds the
  // snippet only for the page the UI actually renders.
  // Exact lines rank first; then folded matches, so a Latin query can
  // find a Hebrew lyric line and the other way round (token sets of
  // norm + skeleton forms, cached and rebuilt when the lyrics map
  // changes size — admin edits merged in later).
  Catalog.prototype.searchLyrics = function (q, voiceFilter, hiddenIds, hiddenSingers) {
    q = (q || '').trim().toLowerCase();
    if (!q) return [];
    var self = this;
    var keys = Object.keys(this.lyrics || {});
    this._ensureLyricsLow(keys);
    // Folded sets may still be building in the background; exact hits
    // return now and folded hits join on a later keystroke.
    var foldedReady = !!this._lyricsFoldedReady;
    if (!foldedReady) this._warmLyricsFolded();
    var qts = queryTokenForms(q);
    function passes(vid) {
      var song = self.songById(vid);
      if (!song) return null;
      if (voiceFilter === 'hide-women' && hasWomensVoice(song.sex)) return null;
      if (hiddenIds && hiddenIds[vid]) return null;
      if (isHiddenSinger(song.artist, hiddenSingers)) return null;
      if (!self._passesAcapella(song)) return null;
      return song;
    }
    function lineAround(cached, at) {
      var lineStart = cached.text.lastIndexOf('\n', at) + 1;
      var lineEnd = cached.text.indexOf('\n', at);
      if (lineEnd === -1) lineEnd = cached.text.length;
      return cached.text.slice(lineStart, lineEnd).trim();
    }
    var exact = [], folded = [], seen = {};
    keys.forEach(function (vid) {
      var cached = self._lyricsLow[vid];
      if (!cached) return;
      var at = cached.low.indexOf(q);
      if (at !== -1) {
        var song = passes(vid);
        if (song) { exact.push({ song: song, line: lineAround(cached, at) }); seen[vid] = 1; }
        return;
      }
      if (!foldedReady || !qts.length) return;
      // Folded AND match: every query token hits a norm or skeleton
      // token of the lyrics (set lookups only — fast over 3,678 songs).
      var score = 0;
      for (var i = 0; i < qts.length; i++) {
        var qt = qts[i];
        if (cached.norms[qt.norm]) { score += 100; continue; }
        var qs = querySkels(qt), hit = 0;
        for (var j = 0; j < qs.length; j++) {
          if (cached.skels[qs[j].s]) { hit = Math.max(hit, 60 - qs[j].pen); }
        }
        if (!hit) return;
        score += hit;
      }
      var song2 = passes(vid);
      if (song2) folded.push({ song: song2, line: '', _cached: cached, _qts: qts, score: score, vid: vid });
    });
    folded.sort(function (a, b) { return b.score - a.score; });
    var out = exact.slice();
    folded.forEach(function (f) {
      if (!seen[f.vid]) out.push(f);
    });
    return out;
  };
  // Snippet line for one searchLyrics hit, built on demand (folded
  // hits defer it so returning every match stays cheap).
  Catalog.prototype.lyricsLineFor = function (hit) {
    if (!hit) return '';
    if (hit.line) return hit.line;
    if (!hit._cached) return '';
    var qts = hit._qts || [];
    var lines = hit._cached.text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var forms = searchTokens(lines[i]).map(tokenForm);
      var ok = qts.every(function (qt) {
        return forms.some(function (f) { return tokenMatchScore(qt, f) >= 40; });
      });
      if (ok && lines[i].trim()) { hit.line = lines[i].trim(); return hit.line; }
    }
    for (var j = 0; j < lines.length; j++) {
      var f2 = searchTokens(lines[j]).map(tokenForm);
      if (qts[0] && f2.some(function (f) { return tokenMatchScore(qts[0], f) >= 40; }) && lines[j].trim()) {
        hit.line = lines[j].trim(); return hit.line;
      }
    }
    return '';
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
    if (added) {
      self._searchIdx = null; self._searchIdxPartial = null; self._warmingSearchIdx = false;
      self._buildAlbums();
      self.warmSearchIndex();
    }
    return added;
  };

  // Exposed for node tests of the folding rules.
  Catalog._tokenForm = tokenForm;
  Catalog._searchTokens = searchTokens;
  Catalog._tokenMatchScore = tokenMatchScore;
  window.JMCatalog = Catalog;
})();
