/* Jewish Music — lyrics.
   Word-by-word highlighting ONLY when synced timing exists (lrclib.net LRC).
   Bundled lyrics.json is plain text (NO timing) -> plain display, never faked,
   EXCEPT entries merged from Tab in v1.24: {"t": [[ms, "line"], ...]} which
   carry line-level timing (ms) and resolve as synced lines with no words.
   LRC format: [mm:ss.xx] line text, optionally with per-word <mm:ss.xx> tags
   (enhanced LRC). Word highlight only when word tags are present. */
(function () {
  'use strict';

  function parseLRC(text) {
    var lines = [], words = [];
    var hasWordTiming = false;
    (text || '').split('\n').forEach(function (raw) {
      var m = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
      if (!m) return;
      var t = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      var body = m[3] || '';
      // Word tags: <mm:ss.xx>word
      var wtags = body.match(/<\d+:\d+(?:\.\d+)?>/g);
      if (wtags && wtags.length > 1) {
        hasWordTiming = true;
        var parts = body.split(/(<\d+:\d+(?:\.\d+)?>)/g).filter(Boolean);
        var cur = null;
        parts.forEach(function (p) {
          var wm = p.match(/^<(\d+):(\d+(?:\.\d+)?)>$/);
          if (wm) cur = { t: parseInt(wm[1], 10) * 60 + parseFloat(wm[2]), text: '' };
          else if (cur) { cur.text += p; words.push(cur); cur = null; }
        });
      }
      lines.push({ t: t, text: body.replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim() });
    });
    lines = lines.filter(function (l) { return l.text; });
    lines.sort(function (a, b) { return a.t - b.t; });
    words.sort(function (a, b) { return a.t - b.t; });
    return { lines: lines, words: hasWordTiming ? words : [], synced: lines.length > 0 };
  }

  function lrcBase() {
    return (window.JM_CONFIG && window.JM_CONFIG.LRC_API) || 'https://lrclib.net/api/get';
  }

  // Raw /api/get response (syncedLyrics and/or plainLyrics, or an error).
  function fetchGet(artist, title) {
    var url = lrcBase() + '?artist_name=' + encodeURIComponent(artist || '') + '&track_name=' + encodeURIComponent(title || '');
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('no lyrics');
      return r.json();
    });
  }

  // Loose search: /api/search on the same host as LRC_API ('/get' -> '/search').
  // Returns the array of results (each may carry syncedLyrics / plainLyrics).
  function fetchSearch(artist, title) {
    var searchBase = lrcBase().replace(/\/get$/, '/search');
    var url = searchBase + '?artist_name=' + encodeURIComponent(artist || '') + '&track_name=' + encodeURIComponent(title || '');
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('no lyrics');
      return r.json();
    }).then(function (d) {
      if (!Array.isArray(d)) throw new Error('no lyrics');
      return d;
    });
  }

  // Parse an LRC text; returns the parsed object, or null when it has no lines.
  function trySyncedText(syncedText) {
    if (!syncedText) return null;
    var parsed = parseLRC(syncedText);
    return parsed.synced ? parsed : null;
  }

  function fetchSynced(artist, title) {
    return fetchGet(artist, title).then(function (d) {
      if (!d || !d.syncedLyrics) throw new Error('no synced lyrics');
      var parsed = parseLRC(d.syncedLyrics);
      if (!parsed.synced) throw new Error('no synced lyrics');
      return parsed;
    });
  }

  // jyrics.com fallback (v1.11): LAST resort before 'none'. Plain HTML fetch
  // + parse — the WordPress REST API does not find these lyrics (they are a
  // custom "lyrics" post type, not searchable via wp-json), so no API.
  // music-table.com is NOT used (HTTP 403, bot protection, no public API).
  // Returns the plain text, or null. Every step is guarded so a jyrics
  // failure silently falls through to 'none' (never a crash or error toast).
  // Note: on Android the page is file:// with AllowUniversalAccessFromFileURLs
  // already set, so the cross-origin fetch works. On the web app (https
  // origin) jyrics likely sends no CORS headers, so the fetch may fail
  // there and fall through to 'none' — acceptable, do not work around it.
  function parseHTMLDoc(html) {
    if (typeof DOMParser !== 'undefined') {
      try { return new DOMParser().parseFromString(html, 'text/html'); } catch (e) { return null; }
    }
    return null; // no DOMParser (node tests): use the regex fallback below
  }

  // Regex fallback for environments without DOMParser (node tests only).
  // The real WebView/browser path always uses DOMParser above.
  function regexLyricLinks(html) {
    var out = [];
    var re = /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
    while ((m = re.exec(html)) !== null) {
      out.push({ href: m[1], text: m[2].replace(/<[^>]+>/g, '').trim() });
    }
    return out;
  }
  function regexLyricText(html) {
    var m = html.match(/<div[^>]*class="[^"]*lyric-text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    return m ? m[1] : '';
  }

  function decodeEntities(s) {
    return (s || '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
  }

  // <br> -> newline, </p> -> newline, strip remaining tags, decode entities,
  // trim lines, drop empty lines.
  function cleanLyricHTML(html) {
    var t = (html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    t = decodeEntities(t);
    var lines = t.split('\n').map(function (l) { return l.trim(); }).filter(function (l) { return l; });
    return lines.join('\n');
  }

  function fetchJyrics(artist, title) {
    var firstWord = (artist || '').trim().split(/\s+/)[0] || '';
    var searchUrl = 'https://www.jyrics.com/search/' + encodeURIComponent(title || '') + '/';
    function pickLink(links) {
      var ok = links.filter(function (l) { return /\/lyrics\/[^/]+\/$/.test(l.href); });
      if (!ok.length) return null;
      if (firstWord) {
        var w = firstWord.toLowerCase();
        for (var i = 0; i < ok.length; i++) {
          if ((ok[i].href + ' ' + ok[i].text).toLowerCase().indexOf(w) !== -1) return ok[i].href;
        }
      }
      return ok[0].href;
    }
    function linksFromDoc(doc) {
      if (!doc) return [];
      var as = doc.querySelectorAll('a'), out = [];
      for (var i = 0; i < as.length; i++) out.push({ href: as[i].getAttribute('href') || '', text: as[i].textContent || '' });
      return out;
    }
    return fetch(searchUrl).then(function (r) {
      if (!r.ok) throw new Error('jyrics search failed');
      return r.text();
    }).then(function (html) {
      var doc = parseHTMLDoc(html);
      var links = doc ? linksFromDoc(doc) : regexLyricLinks(html);
      var href = pickLink(links);
      if (!href) throw new Error('no jyrics link');
      var url = href.indexOf('http') === 0 ? href
        : 'https://www.jyrics.com' + (href.charAt(0) === '/' ? href : '/' + href);
      return fetch(url).then(function (r2) {
        if (!r2.ok) throw new Error('jyrics page failed');
        return r2.text();
      });
    }).then(function (html) {
      var doc = parseHTMLDoc(html);
      var inner = '';
      if (doc) {
        var el = doc.querySelector('.lyric-text');
        inner = el ? el.innerHTML : '';
      } else {
        inner = regexLyricText(html);
      }
      var text = cleanLyricHTML(inner);
      if (!text) throw new Error('no jyrics text');
      return text;
    }).catch(function () { return null; });
  }

  // Bundled lyrics.json may hold a TIMED entry from Tab's merge:
  // {"t": [[ms, "line text"], ...]} — line-level timing only, NOT
  // word-by-word. Convert ms -> seconds and return it as line-level
  // synced lyrics (words: []), which the renderer already supports.
  // Returns the synced object, or null when the entry is not a valid
  // timed dict. A dict merged as-is would render as "[object Object]",
  // so plain-string entries must never fall through to the text path
  // below — a malformed dict returns null and falls through to jyrics.
  function parseTimedEntry(entry) {
    if (!entry || typeof entry !== 'object' || !Array.isArray(entry.t)) return null;
    var lines = [];
    entry.t.forEach(function (pair) {
      if (!Array.isArray(pair) || pair.length < 2) return;
      var ms = Number(pair[0]);
      var text = String(pair[1] == null ? '' : pair[1]).trim();
      if (!isFinite(ms) || !text) return;
      lines.push({ t: ms / 1000, text: text });
    });
    if (!lines.length) return null;
    lines.sort(function (a, b) { return a.t - b.t; });
    return { kind: 'synced', lines: lines, words: [], text: '' };
  }

  // Resolve lyrics for a song. Order (v1.24 — the ADMIN's lyrics override
  // wins FIRST, before lrclib and before the bundled file; before v1.24
  // it was checked at step 4, after lrclib, so a live lrclib result hid
  // the admin's words):
  //   0. admin override (catalog.adminLyrics, from the lyrics_edits table
  //      via the backend overlay — set by app.js; a timed dict is parsed
  //      the same way as a bundled timed entry, plain text is plain)
  //   1. /api/get synced lyrics
  //   2. /api/search — first result with synced lyrics
  //   3. plain lyrics — first the /api/get response (if it had plain but no
  //      synced), then the first /api/search result with plainLyrics
  //   4. bundled lyrics.json by videoId — timed {"t": [[ms, text], ...]}
  //      (line-level synced) or plain text (v1.24)
  //   5. jyrics.com (plain text — last resort, only for songs nothing else has)
  //   6. none ("No lyrics" — correct when nothing anywhere has the lyrics)
  // Word-by-word highlighting ONLY for synced LRC with word tags (never
  // faked for plain text).
  // Returns {kind:'synced'|'plain'|'none', lines, words, text}
  function resolveLyrics(catalog, song) {
    var plainFromGet = '';
    // Step 0 — admin override first. It lives in its own map
    // (catalog.adminLyrics) so it is never confused with the bundled
    // lyrics.json, which shares catalog.lyrics and stays at step 4.
    var ov = (catalog && catalog.adminLyrics && catalog.adminLyrics[song.videoId]) || null;
    if (ov) {
      var timedOv = parseTimedEntry(ov);
      if (timedOv) return Promise.resolve(timedOv);
      if (typeof ov === 'string' && ov.trim()) {
        return Promise.resolve({ kind: 'plain', lines: [], words: [], text: ov });
      }
    }
    return fetchGet(song.artist, song.title).then(function (d) {
      if (d && d.syncedLyrics) {
        var parsed = trySyncedText(d.syncedLyrics);
        if (parsed) return { kind: 'synced', lines: parsed.lines, words: parsed.words, text: '' };
      }
      if (d && d.plainLyrics) plainFromGet = d.plainLyrics;
      return null;
    }).catch(function () { return null; }).then(function (hit) {
      if (hit) return hit;
      return fetchSearch(song.artist, song.title).then(function (results) {
        for (var i = 0; i < results.length; i++) {
          var parsed = trySyncedText(results[i].syncedLyrics);
          if (parsed) return { kind: 'synced', lines: parsed.lines, words: parsed.words, text: '' };
        }
        if (plainFromGet) return { kind: 'plain', lines: [], words: [], text: plainFromGet };
        for (var j = 0; j < results.length; j++) {
          if (results[j].plainLyrics) return { kind: 'plain', lines: [], words: [], text: results[j].plainLyrics };
        }
        return null;
      }).catch(function () {
        if (plainFromGet) return { kind: 'plain', lines: [], words: [], text: plainFromGet };
        return null;
      });
    }).then(function (hit) {
      if (hit) return hit;
      // Step 4 — bundled lyrics.json. It loads lazily in the background
      // (jm-v164), so wait for it here if it is still loading — otherwise
      // a song opened seconds after launch would wrongly show "No lyrics".
      return catalog.ensureLyrics().then(function () {
        var entry = (catalog.lyrics && catalog.lyrics[song.videoId]) || null;
        if (entry) {
          // Timed dict {"t": [[ms, text], ...]} -> line-level synced (v1.24).
          var timed = parseTimedEntry(entry);
          if (timed) return timed;
          // Plain string -> plain display (never faked timing).
          if (typeof entry === 'string') return { kind: 'plain', lines: [], words: [], text: entry };
        }
        return fetchJyrics(song.artist, song.title).then(function (jtext) {
          if (jtext) return { kind: 'plain', lines: [], words: [], text: jtext };
          return { kind: 'none', lines: [], words: [], text: '' };
        });
      });
    });
  }

  // Given playback position (sec), return active line index and active word index.
  function activeAt(lyr, pos) {
    var li = -1, wi = -1;
    if (lyr.lines) for (var i = 0; i < lyr.lines.length; i++) if (lyr.lines[i].t <= pos) li = i;
    if (lyr.words) for (var j = 0; j < lyr.words.length; j++) if (lyr.words[j].t <= pos) wi = j;
    return { line: li, word: wi };
  }

  // Stream E — free, no-key translation of lyrics.
  // Primary: Google's free web endpoint (translate.googleapis.com,
  // client=gtx — no key, no account). It works from a real browser /
  // phone; Google blocks some datacenter IPs, so the sandbox curl test
  // gets a bot page — that does NOT mean it fails on the user's phone.
  // Fallback: MyMemory (api.mymemory.translated.net — free, no key,
  // 500 chars per request anonymous, daily quota per IP). Both are
  // tried in order; if neither answers, the promise rejects and the UI
  // says translation is unavailable. NOTHING is ever invented: a failed
  // translation shows an error, never made-up words.
  // Text is chunked at line boundaries so translated lines stay aligned
  // with the original lines (the UI pairs them line by line).
  function chunkLines(text, maxLen) {
    var chunks = [], cur = '';
    (text || '').split('\n').forEach(function (ln) {
      var add = (cur ? '\n' : '') + ln;
      if (cur && cur.length + add.length > maxLen) { chunks.push(cur); cur = ln; }
      else cur += add;
    });
    if (cur || !chunks.length) chunks.push(cur);
    return chunks;
  }
  function translateGoogleChunk(chunk, target) {
    var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' +
      encodeURIComponent(target || 'en') + '&dt=t&q=' + encodeURIComponent(chunk);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('google translate failed');
      return r.json();
    }).then(function (d) {
      if (!d || !Array.isArray(d[0])) throw new Error('google translate bad reply');
      var out = d[0].map(function (seg) { return seg && seg[0] ? seg[0] : ''; }).join('');
      if (!out.trim()) throw new Error('google translate empty');
      return out;
    });
  }
  function translateMyMemoryChunk(chunk, target) {
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(chunk) +
      '&langpair=auto|' + encodeURIComponent(target || 'en');
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('mymemory failed');
      return r.json();
    }).then(function (d) {
      if (!d || d.responseStatus !== 200 || !d.responseData || !d.responseData.translatedText) throw new Error('mymemory bad reply');
      return d.responseData.translatedText;
    });
  }
  function translateChain(chunks, target, fn) {
    var out = [];
    var chain = Promise.resolve();
    chunks.forEach(function (c, i) {
      chain = chain.then(function () { return fn(c, target); }).then(function (t) { out[i] = t; });
    });
    return chain.then(function () { return out.join('\n'); });
  }
  function translate(text, target) {
    target = target || 'en';
    if (!(text || '').trim()) return Promise.reject(new Error('nothing to translate'));
    var chunks = chunkLines(text, 4000);
    return translateChain(chunks, target, translateGoogleChunk).catch(function () {
      // Google blocked / unreachable — fall back to MyMemory, chunked
      // smaller (500 chars per anonymous request).
      var small = chunkLines(text, 450);
      return translateChain(small, target, translateMyMemoryChunk);
    });
  }

  window.JMLyrics = { parseLRC: parseLRC, parseTimedEntry: parseTimedEntry, fetchSynced: fetchSynced, fetchGet: fetchGet, fetchSearch: fetchSearch, fetchJyrics: fetchJyrics, resolveLyrics: resolveLyrics, activeAt: activeAt, translate: translate };
})();
