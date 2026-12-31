/* Jewish Music — UI app. Single-page app: hash router, all screens.
   Shared by the Android WebView and both web apps. */
(function () {
  'use strict';

  // v1.24: apply the saved theme BEFORE first paint. The stored theme is
  // read straight from localStorage here (before boot / the store exist),
  // so the first frame never flashes the default theme.
  try {
    var __jmRaw = localStorage.getItem('jm-store-v1');
    var __jmTheme = 'gold';
    if (__jmRaw) __jmTheme = (JSON.parse(__jmRaw).theme) || 'gold';
    if (['gold', 'oled', 'midnight'].indexOf(__jmTheme) === -1) __jmTheme = 'gold';
    if (document.body) document.body.className = 'theme-' + __jmTheme;
  } catch (e) {}

  // Genre order (his call, from the numbered Genres screenshot): the
  // tiles on the Genres page and the chips on Home both follow this
  // order — NOT alphabetical. 1 Chasidish, 2 English, 3 Israeli,
  // 4 Bands (was Chasunah — renamed, all bands live here), 5 Chill,
  // 6 Women, 7 Kids, 8 Chazzanut, 9 Acapella, 10 Choirs (choirs get
  // their own genre — they are not acapella-only).
  var GENRE_ORDER = ['Chasidish', 'English', 'Israeli', 'Bands', 'Chill', 'Choirs', 'Women', 'Kids', 'Chazzanut', 'Acapella'];

  var App = {
    catalog: null, store: null, api: null, player: null,
    route: 'home', routeArg: null, homeTab: 'music',
    searchQ: '', lyricsCache: {}, lyricsPos: 0,
    adminTab: 'users', settingsSection: null,
    historyStack: [], // for the back rule
    started: false,
    _updateAvailable: false, _updateVersion: '', _updateDismissed: false, _updateChecked: false,
    _adminSettings: {} // app_settings key/value (default_max_devices, ...)
  };
  window.JMApp = App;
  // #15 long-press icon "Resume playing": native calls this (retrying);
  // take it immediately, play persisted queue/history once ready.
  window.__jmResumeShortcut = function () {
    window.__jmResumeShortcutPending = false;
    var tries = 0;
    (function attempt() {
      tries++;
      try {
        if (App.player && App.catalog && App.catalog.loaded && App.store) {
          if (App.player.current && App.player.queue && App.player.queue.length) { App.player.resume(); return; }
          var ids = App.store.get('queue') || [];
          var songs = ids.map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
          if (!songs.length) {
            var hist = App.store.get('history') || [];
            songs = hist.map(function (h) { return App.catalog.songById(h.videoId); }).filter(Boolean);
          }
          if (songs.length) { App.player.playSong(songs[0], songs); return; }
        }
      } catch (e) {}
      if (tries < 40) setTimeout(attempt, 500);
    })();
    return true;
  };

  /* ---------- helpers ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  // jm-v230: hqdefault is 480x360 with black bars baked in top/bottom
  // (the art is the middle 480x270), so cover into a square box showed
  // letterbox bars ("the pictures don't fill the box"). Small thumbs use
  // mqdefault (320x180, true 16:9, no bars) and fill their box. Big
  // square cards keep hqdefault via thumbCard and CSS scale-crops the
  // bars (see app.css), staying sharper than mq at card size.
  function thumb(song) { return (song.thumb || ('https://i.ytimg.com/vi/' + song.videoId + '/mqdefault.jpg')).replace('/hqdefault.jpg', '/mqdefault.jpg'); }
  function thumbCard(song) { return (song.thumb || ('https://i.ytimg.com/vi/' + song.videoId + '/hqdefault.jpg')).replace('/mqdefault.jpg', '/hqdefault.jpg'); }
  function thumbSmallUrl(u) { return String(u || '').replace('/hqdefault.jpg', '/mqdefault.jpg'); }
  // jm-v220: the big Now Playing art needs the 1280x720 maxres image —
  // on a retina phone screen even the 480px hqdefault looks blurry when
  // stretched to fill the art box. Falls back to hqdefault when a video
  // has no maxres image (older/low-res uploads).
  function thumbBig(song) { return 'https://i.ytimg.com/vi/' + song.videoId + '/maxresdefault.jpg'; }
  // v1.18: drawn SVG heart (Bobov Friends, 2026-11-22) — the text ♥/♡
  // hearts render spindly in the phone's font. Filled pink when fav.
  function heartSvg(fav, size) {
    var s = size || 22;
    var fill = fav ? 'currentColor' : 'none';
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="' + fill + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
  }
  // v1.18: thick drawn arrows — the text › / → / ← glyphs render thin
  // and spindly in the phone's font, same problem as the text hearts.
  function chevSvg() {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 5 16 12 9 19"/></svg>';
  }
  // jm-v215: drawn menu icons — the text glyphs (▤, ⬇, ☰, 🎤) render
  // thin/spindly in the phone's font. Same currentColor stroke style
  // as heartSvg/chevSvg, so they match the app's gold/white text.
  function playlistAddSvg(size) {
    var s = size || 18;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h13"/><path d="M4 12h13"/><path d="M4 18h8"/><path d="M18 14v6"/><path d="M15 17h6"/></svg>';
  }
  function downloadSvg(size) {
    var s = size || 18;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M6.5 11.5L12 17l5.5-5.5"/><path d="M4 20.5h16"/></svg>';
  }
  function queueSvg(size) {
    var s = size || 22;
    // jm-v220 fix: the stem sat exactly on the note head's right edge
    // (x 19.6 = the circle's tangent point), so it only touched the head
    // at ONE point and looked disconnected — a little piece missing.
    // The stem is now at x 19, inside the head, so it solidly overlaps
    // the filled circle and the note reads as one piece.
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h10"/><path d="M3 12h10"/><path d="M3 18h5"/><circle cx="17" cy="18" r="2.6" fill="currentColor" stroke="none"/><path d="M19 18V8"/><path d="M19 8c2 .4 3 1.5 3.2 3.2"/></svg>';
  }
  function lyricsSvg(size) {
    var s = size || 22;
    // jm-v216 fix: the lines were not even — top margin 5, bottom 2.5,
    // so they sat low and uneven. Now three equal lines, evenly spaced
    // and centered in the bubble (6.5 / 10 / 13.5, 3.5 margins).
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 6.5h8"/><path d="M8 10h8"/><path d="M8 13.5h8"/></svg>';
  }
  // jm-v215: Now Playing bottom row icons (his screenshot, 2026-12-06) —
  // shuffle / repeat move up to the transport row, sleep + speed join
  // the labeled tools row. Same currentColor stroke style.
  function shuffleSvg(size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>';
  }
  function repeatSvg(size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  }
  function sleepSvg(size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2.5 1.5"/><path d="M9.5 2.5h5"/><path d="M12 2.5V6.5"/></svg>';
  }
  function speedSvg(size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 18a8.5 8.5 0 1 1 15 0"/><path d="M12 14.5L15.5 11"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none"/></svg>';
  }
  function moreSvg(size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.8" fill="currentColor" stroke="none"/></svg>';
  }
  function arrowSvg(dir) {
    if (dir === 'left') return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="20" y1="12" x2="4" y2="12"/><polyline points="11 6 5 12 11 18"/></svg>';
    return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="12" x2="20" y2="12"/><polyline points="13 6 19 12 13 18"/></svg>';
  }
  // Password eye: open eye when the password is hidden (tap to show),
  // eye with a slash when it is showing (tap to hide).
  function eyeSvg(showing) {
    var slash = showing ? '<line x1="2" y1="2" x2="22" y2="22"/>' : '';
    return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>' + slash + '</svg>';
  }
  // Password field with a little eye button to show/hide what was typed.
  function pwField(id, placeholder, autocomplete) {
    return '<div class="pw-wrap"><input id="' + id + '" class="txt" type="password" placeholder="' + placeholder + '"' + (autocomplete ? ' autocomplete="' + autocomplete + '"' : '') + '>' +
      '<button type="button" class="pw-eye" data-action="toggle-pw" data-target="' + id + '" aria-label="Show password">' + eyeSvg(false) + '</button></div>';
  }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.getElementById('app').appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }
  // jm-v243 mic permission: in the app, ask Android properly first
  // (system prompt) instead of letting voice fail as "blocked".
  function ensureMic(cb) {
    if (window.JM && window.JM.requestMicPermission) {
      var name = '__jmMicCb' + Date.now();
      window[name] = function (granted) { delete window[name]; cb(!!granted); };
      try { window.JM.requestMicPermission(name); return; }
      catch (e) { delete window[name]; }
    }
    cb(true); // web: browser prompts itself
  }
  function showMicBlocked(what) {
    var old = document.getElementById('mic-blocked');
    if (old) old.remove();
    var d = document.createElement('div');
    d.id = 'mic-blocked'; d.className = 'mic-blocked';
    d.innerHTML = '<div class="mic-blocked-box"><h3>Microphone is blocked</h3>' +
      '<p>Jewish Music needs the microphone for ' + esc(what) +
      '. Tap Open Settings, then Permissions, then Microphone, and choose Allow.</p>' +
      '<div class="row"><button class="btn ghost" data-action="mic-dismiss">Not now</button>' +
      '<button class="btn" data-action="mic-open-settings">Open Settings</button></div></div>';
    document.getElementById('app').appendChild(d);
  }
  // Surface a failed local save / unreadable store (store.js dispatches
  // these events; the store cannot toast itself — different scope).
  // Registered at script load so they are in place before App.boot
  // constructs the store.
  window.addEventListener('jm-save-failed', function () { toast("Couldn't save — storage full"); });
  window.addEventListener('jm-store-corrupt', function () { toast("Your saved data couldn't be read"); });
  // v1.36 (#33): the session died (refresh token invalid — revoked,
  // rotated out, or invalidated by a password reset). The Api already
  // cleared the stored + native copies; tell the user and send them to
  // sign in instead of leaving a zombie signed-in state.
  window.addEventListener('jm-session-expired', function () {
    toast('Your sign-in expired — please sign in again');
    try { App.go('signin'); } catch (e) {}
  });
  // v1.35 (#16): a play was recorded — sync the history (debounced).
  window.addEventListener('jm-history', function () { if (App.syncSoon) App.syncSoon(); });
  // v1.32: keep the native session copy in sync (see store.js). The
  // sign-in lives in WebView localStorage, which is per-origin, and
  // the app runs on file:// and https://, so an update looked like a
  // sign-out. The native copy (SharedPreferences) survives updates
  // and is origin-independent. Pass null to clear it on sign-out.
  // Web/PC has no JM bridge — a no-op there. Never throws.
  function saveNativeSession(user) {
    try {
      if (typeof window !== 'undefined' && window.JM && window.JM.saveSession) {
        if (!user) { window.JM.saveSession(''); return; }
        // v1.36 (#28/#32): the native copy carries the device id and a
        // save time, so the device id survives origin flips and the
        // boot reconcile can tell which copy is newer.
        var copy = {};
        Object.keys(user).forEach(function (k) { copy[k] = user[k]; });
        var d = null;
        try { d = App.store ? App.store.get('deviceId') : null; } catch (e) {}
        if (d) copy.deviceId = d;
        copy.savedAt = Date.now();
        window.JM.saveSession(JSON.stringify(copy));
      }
    } catch (e) {}
  }
  // Stream F (22/25): share links. The web app's own URL (the APK
  // WebView is file://, so it falls back to the live GitHub Pages
  // site — same fallback as the update-check origin below).
  function shareBase() {
    return (location.protocol || '').indexOf('http') === 0 ? location.origin : 'https://jewish-music.github.io/jewish-music';
  }
  function songShareLink(videoId) { return shareBase() + '/#/song/' + encodeURIComponent(videoId); }
  function queueShareLink(ids) { return shareBase() + '/#/shared/' + ids.map(encodeURIComponent).join(','); }
  // Share a link through the system share sheet where supported,
  // otherwise copy it and say so — never a dead button.
  function shareLinkOrCopy(title, text, url) {
    if (navigator.share) {
      navigator.share({ title: title, text: text, url: url }).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast('Link copied'); }).catch(function () { toast('Link: ' + url); });
    } else {
      toast('Link: ' + url);
    }
  }
  // Stream F (23): one-tap share card — a designed 1080×1350 image
  // (dark gold, JM branding) drawn on a canvas. Cover art is loaded
  // with CORS; if the thumbnail refuses CORS or is offline the card
  // falls back to a gold ♪ tile so it still generates. Shared through
  // the share sheet with files where supported, otherwise downloaded
  // as a PNG. `done` is always called exactly once.
  function drawShareCard(song, extraLines, done) {
    var W = 1080, H = 1350, finished = false;
    function finish(blob) { if (!finished) { finished = true; done(blob); } }
    function rr(c, x, y, w, h, r) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    if (!ctx) { finish(null); return; }
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#171208'); g.addColorStop(1, '#0b0805');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#f2b544'; ctx.lineWidth = 6; ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.fillStyle = '#f2b544'; ctx.font = '700 44px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('\u266A  JEWISH MUSIC', W / 2, 110);
    var coverX = (W - 640) / 2, coverY = 170, coverS = 640;
    function drawCoverFallback() {
      ctx.fillStyle = '#241a08'; ctx.fillRect(coverX, coverY, coverS, coverS);
      ctx.fillStyle = '#f2b544'; ctx.font = '300 320px sans-serif';
      ctx.fillText('\u266A', W / 2, coverY + coverS / 2 + 110);
    }
    function drawText() {
      ctx.fillStyle = '#ffffff'; ctx.font = '800 64px sans-serif';
      var words = String(song.title || '').split(/\s+/), lines = [''], li = 0;
      words.forEach(function (w) {
        var t = (lines[li] ? lines[li] + ' ' : '') + w;
        if (ctx.measureText(t).width > W - 160 && lines[li]) { li++; lines[li] = w; } else lines[li] = t;
      });
      lines = lines.slice(0, 3);
      var y = 1010;
      lines.forEach(function (ln) { ctx.fillText(ln, W / 2, y); y += 78; });
      ctx.fillStyle = '#f2b544'; ctx.font = '500 44px sans-serif';
      ctx.fillText(song.artist || '', W / 2, y + 10);
      ctx.fillStyle = '#b8a888'; ctx.font = '400 34px sans-serif';
      (extraLines || []).forEach(function (ln, i) { ctx.fillText(ln, W / 2, H - 130 + i * 46); });
      ctx.fillStyle = '#f2b544'; ctx.font = '500 32px sans-serif';
      ctx.fillText('jewish-music.github.io/jewish-music', W / 2, H - 60);
      if (cv.toBlob) cv.toBlob(function (b) { finish(b); }, 'image/png');
      else finish(null);
    }
    function drawCover(img) {
      try {
        ctx.save(); rr(ctx, coverX, coverY, coverS, coverS, 36); ctx.clip();
        ctx.drawImage(img, coverX, coverY, coverS, coverS); ctx.restore();
      } catch (e) { drawCoverFallback(); }
      ctx.strokeStyle = '#f2b544'; ctx.lineWidth = 4;
      rr(ctx, coverX, coverY, coverS, coverS, 36); ctx.stroke();
      drawText();
    }
    var img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = function () { drawCover(img); };
    img.onerror = function () { drawCoverFallback(); drawText(); };
    try { img.src = thumb(song); } catch (e) { drawCoverFallback(); drawText(); }
    // If the thumbnail hangs (offline), still produce the card.
    setTimeout(function () { if (!img.complete) { drawCoverFallback(); drawText(); } }, 4000);
  }
  function shareCardBlob(blob, fileName) {
    if (!blob) { toast('Could not make the card'); return; }
    var file = null;
    try { file = new File([blob], fileName, { type: 'image/png' }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(function () {});
      return;
    }
    // No share sheet with files — download the PNG, then SHOW it, so he
    // can see it and share it (he tapped Share as card, got only a
    // "saved" toast, and could not find the file anywhere).
    try {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = fileName; a.click();
      showSheet('<h3 style="margin-bottom:10px">Your card</h3>' +
        '<div style="text-align:center"><img src="' + url + '" style="max-width:100%;border-radius:12px" alt="Share card"></div>' +
        '<div style="color:var(--muted);text-align:center;margin-top:10px">Saved to Downloads — long-press the picture to share or save it.</div>');
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
      toast('Card saved to Downloads');
    } catch (e) { toast('Could not save the card'); }
  }
  function shareSongCard(song) {
    if (!song) { toast('Nothing to share'); return; }
    toast('Making your card…');
    drawShareCard(song, [], function (blob) { shareCardBlob(blob, 'jewish-music-' + song.videoId + '.png'); });
  }
  function sharePlaylistCard(pl) {
    if (!pl) { toast('Nothing to share'); return; }
    var first = pl.songs[0] ? App.catalog.songById(pl.songs[0]) : null;
    var fake = { videoId: (first && first.videoId) || '', title: pl.name, artist: 'Playlist', thumb: first ? thumb(first) : '' };
    toast('Making your card…');
    drawShareCard(fake, [pl.songs.length + ' songs'], function (blob) { shareCardBlob(blob, 'jewish-music-playlist.png'); });
  }
  // Require Login (admin toggle): when ON, nobody plays without an account.
  function requireLoginOk() {
    if (App.store.get('requireLogin') && !App.store.get('user')) {
      toast('Sign in to play');
      return false;
    }
    return true;
  }

  // v1.16: per-user locks from the admin (profile row at sign-in). They
  // used to be loaded and then ignored — the admin could block videos /
  // women's voices / downloads for a user and nothing changed. Applied
  // here on sign-in and on boot when a signed-in user is restored:
  //   videos → Block videos forced ON, toggle locked
  //   womenVoices → Women's voices forced hidden, toggle locked
  //   downloads → downloads blocked (checked in the download action)
  // Locks refresh at the next sign-in (the admin's force sign-out
  // exists for that). Cleared on sign-out.
  App.applyUserLocks = function () {
    var u = App.store.get('user');
    var locks = (u && u.locks) || {};
    var al = { videos: !!locks.videos, womenVoices: !!locks.womenVoices, downloads: !!locks.downloads };
    App.store.set('adminLocks', al);
    // #17: forcing the filters used to DESTROY the user's own settings
    // (blockVideos/voiceFilter overwritten, never restored on sign-out).
    // Save the pre-lock values first, and restore them when the lock is
    // lifted (here) or on sign-out (restorePreLockSettings).
    if (al.videos) {
      if (App.store.get('preLockBlockVideos') == null) App.store.set('preLockBlockVideos', App.store.get('blockVideos'));
      App.store.set('blockVideos', true);
    } else if (App.store.get('preLockBlockVideos') != null) {
      App.store.set('blockVideos', App.store.get('preLockBlockVideos'));
      App.store.set('preLockBlockVideos', null);
    }
    if (al.womenVoices) {
      if (App.store.get('preLockVoiceFilter') == null) App.store.set('preLockVoiceFilter', App.store.get('voiceFilter'));
      App.store.set('voiceFilter', 'hide-women');
    } else if (App.store.get('preLockVoiceFilter') != null) {
      App.store.set('voiceFilter', App.store.get('preLockVoiceFilter'));
      App.store.set('preLockVoiceFilter', null);
    }
    if (App.player) App.player._pushSettings();
    if (al.videos) App.homeTab = 'music';
  };
  // #17: give the user's own filter settings back when they sign out —
  // the forced values are the admin's, not theirs.
  App.restorePreLockSettings = function () {
    var pb = App.store.get('preLockBlockVideos');
    if (pb != null) { App.store.set('blockVideos', pb); App.store.set('preLockBlockVideos', null); }
    var pv = App.store.get('preLockVoiceFilter');
    if (pv != null) { App.store.set('voiceFilter', pv); App.store.set('preLockVoiceFilter', null); }
    if (App.player) App.player._pushSettings();
  };
  App.toast = toast; App.esc = esc; App.fmtDur = fmtDur;

  // v1.24 themes: Dark Gold (gold, default), Pure Black (oled), Midnight.
  // The body class drives the CSS variables in app.css; --pink and friends
  // are aliases of --accent, so the whole app recolors with the theme.
  function applyTheme(th) {
    if (['gold', 'oled', 'midnight'].indexOf(th) === -1) th = 'gold';
    if (document.body) document.body.className = 'theme-' + th;
  }
  App.applyTheme = applyTheme;
  // #13: stamp the time whenever a synced setting changes, so the merge
  // can tell a newer local copy from a stale server one.
  App.stampSettings = function () {
    if (App.store) App.store.set('settingsUpdatedAt', Date.now());
  };
  App.setTheme = function (th) {
    if (['gold', 'oled', 'midnight'].indexOf(th) === -1) th = 'gold';
    if (App.store) { App.store.set('theme', th); App.stampSettings(); }
    applyTheme(th);
    App.syncSoon();
    if (App.route === 'settings') App.render();
  };

  function songRow(song, queueList, opts) {
    opts = opts || {};
    var idx = opts.index != null ? '<span class="idx">' + opts.index + '</span>' : '';
    // Stream A: in select mode a checkbox circle (tapping the row toggles
    // it); a gold ↓ marks songs already downloaded offline.
    var selBox = App._selectMode ? '<span class="selbox' + (App._selected[song.videoId] ? ' on' : '') + '">' + (App._selected[song.videoId] ? '✓' : '') + '</span>' : '';
    var dlMark = App.store.isDownloaded(song.videoId) ? '<span class="dlmark" title="Downloaded">⬇</span>' : '';
    return '<button class="songrow' + (App._selected[song.videoId] ? ' sel' : '') + '" data-play="' + esc(song.videoId) + '"' + (opts.video ? ' data-video="1"' : '') + '>' +
      selBox + idx + '<img loading="lazy" src="' + esc(thumb(song)) + '" alt="">' +
      '<span class="mid"><span class="t">' + esc(song.title) + '</span>' +
      '<span class="s" style="display:block">' + esc(song.artist) + (song.album ? ' • ' + esc(song.album) : '') + ' • ' + fmtDur(song.duration) + '</span></span>' +
      dlMark +
      (opts.showFav ? '<span class="heart' + (App.store.isFav(song.videoId) ? ' on' : '') + '" data-fav="' + esc(song.videoId) + '">' + heartSvg(App.store.isFav(song.videoId), 20) + '</span>' : '') +
      '<span class="menu" data-menu="' + esc(song.videoId) + '">⋮</span></button>';
  }
  function vCard(song) {
    return '<div class="vcard' + (App._selected[song.videoId] ? ' sel' : '') + '"><button style="display:block;width:100%;text-align:left" data-play="' + esc(song.videoId) + '">' +
      '<span class="thumb"><img loading="lazy" src="' + esc(thumbCard(song)) + '" alt=""><span class="play"><span>▶</span></span>' +
      (App._selectMode ? '<span class="selbox' + (App._selected[song.videoId] ? ' on' : '') + '">' + (App._selected[song.videoId] ? '✓' : '') + '</span>' : '') +
      (App.store.isDownloaded(song.videoId) ? '<span class="dlmark-card" title="Downloaded">⬇</span>' : '') + '</span>' +
      '<span class="t" style="display:block">' + esc(song.title) + '</span>' +
      '<span class="s" style="display:block">' + esc(song.artist) + ' • ' + fmtDur(song.duration) + '</span></button></div>';
  }
  // v1.24 (Task C, Videos tab): a VIDEO card — tapping it plays in video
  // mode (data-video="1", handled in the data-play click delegation),
  // with a duration badge bottom-right on the art and the year below
  // (Tab's web app: "Lo Lecham… — Ishay Ribo · 2026").
  // Tab's video card (media-card wide): 16:9 picture on top, dark text area
  // below. Uses hqdefault like Tab — in a 16:9 box it crops top/bottom and
  // fills the box, so square album art shows no side bars.
  function thumbVideo(song) { return 'https://i.ytimg.com/vi/' + song.videoId + '/hqdefault.jpg'; }
  function videoCard(song) {
    return '<div class="mediacard' + (App._selected[song.videoId] ? ' sel' : '') + '"><button style="display:block;width:100%;text-align:left" data-play="' + esc(song.videoId) + '" data-video="1">' +
      '<span class="mthumb"><img loading="lazy" src="' + esc(thumbVideo(song)) + '" alt=""><span class="dur-tag">' + fmtDur(song.duration) + '</span>' +
      (App._selectMode ? '<span class="selbox' + (App._selected[song.videoId] ? ' on' : '') + '">' + (App._selected[song.videoId] ? '✓' : '') + '</span>' : '') +
      (App.store.isDownloaded(song.videoId) ? '<span class="dlmark-card" title="Downloaded">⬇</span>' : '') + '</span>' +
      '<span class="mbody"><span class="mtitle">' + esc(song.title) + '</span>' +
      '<span class="msub">' + esc(song.artist) + (song.year ? ' • ' + song.year : '') + '</span></span></button></div>';
  }
  // The layout switch (List <-> Grid) — global via listLayout in the store.
  function layoutToggleBtn() {
    var lay = App.store.get('listLayout') || 'list';
    return '<button class="btn-outline" data-action="toggle-layout" style="padding:6px 12px;font-size:12px">' + (lay === 'list' ? '⊞ Grid' : '☰ List') + '</button>';
  }
  // Stream A: sort + multi-select, next to the layout toggle. Sort is
  // display-only (the stored list order never changes) and the preference
  // lives in the store key listSort.
  var SORT_LABELS = { 'default': 'Sort', title: 'Title', singer: 'Singer', newest: 'Newest', oldest: 'Oldest', longest: 'Longest' };
  function sortLabel() { return SORT_LABELS[App.store.get('listSort') || 'default'] || 'Sort'; }
  function sortBtn() {
    return '<button class="btn-outline" data-action="sort-menu" style="padding:6px 12px;font-size:12px">⇅ ' + esc(sortLabel()) + '</button>';
  }
  function selectBtn() {
    return '<button class="btn-outline" data-action="toggle-select" style="padding:6px 12px;font-size:12px">' + (App._selectMode ? '✕ Done' : '✓ Select') + '</button>';
  }
  // The tools row for list pages: Sort + Select + layout toggle.

  // jm-v238: EVERY Shuffle press is a fresh random draw. Crypto
  // Fisher-Yates, no seed, and the songs that started the last shuffle
  // from this same place are pushed to the back half, so pressing
  // Shuffle again never replays the same opening songs in the same
  // order (he rarely finishes a list before restarting shuffle).
  var _lastShuffleHead = {};
  function freshShuffle(list, key) {
    var a = (list || []).slice();
    function rnd(n) {
      if (window.crypto && crypto.getRandomValues) { var u = new Uint32Array(1); crypto.getRandomValues(u); return u[0] % n; }
      return Math.floor(Math.random() * n);
    }
    for (var i = a.length - 1; i > 0; i--) { var j = rnd(i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; }
    var prev = _lastShuffleHead[key || ''] || [];
    if (a.length > 4 && prev.length) {
      var prevSet = {}; prev.forEach(function (id) { prevSet[id] = 1; });
      var front = [], back = [];
      a.forEach(function (s) { (prevSet[s.videoId] ? back : front).push(s); });
      // Keep at least half the list up front even for small lists.
      if (front.length >= Math.ceil(a.length / 2)) a = front.concat(back);
      else if (a[0] && prevSet[a[0].videoId]) { var k = 1 + rnd(a.length - 1); var t2 = a[0]; a[0] = a[k]; a[k] = t2; }
    }
    _lastShuffleHead[key || ''] = a.slice(0, 10).map(function (s) { return s.videoId; });
    return a;
  }
  function listToolsHTML() {
    return '<div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:10px">' + sortBtn() + selectBtn() + layoutToggleBtn() + '</div>';
  }
  // The same three buttons, right-aligned next to a section heading.
  function listToolsInlineHTML() {
    return '<div style="display:flex;gap:8px">' + sortBtn() + selectBtn() + layoutToggleBtn() + '</div>';
  }
  function applyListSort(list) {
    var mode = App.store.get('listSort') || 'default';
    if (!list) return [];
    var arr = list.slice();
    if (mode === 'title') arr.sort(function (a, b) { return (a.title || '').localeCompare(b.title || ''); });
    else if (mode === 'singer') arr.sort(function (a, b) { return ((a.artist || '') + (a.title || '')).localeCompare((b.artist || '') + (b.title || '')); });
    else if (mode === 'newest') arr.sort(function (a, b) { return (b.year || 0) - (a.year || 0) || (a.title || '').localeCompare(b.title || ''); });
    else if (mode === 'oldest') arr.sort(function (a, b) { return (a.year || 0) - (b.year || 0) || (a.title || '').localeCompare(b.title || ''); });
    else if (mode === 'longest') arr.sort(function (a, b) { return (b.duration || 0) - (a.duration || 0); });
    return arr;
  }
  function openSortMenu() {
    var cur = App.store.get('listSort') || 'default';
    var opts = [['default', 'Default order'], ['title', 'Title A–Z'], ['singer', 'Singer A–Z'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['longest', 'Longest first']];
    showSheet('<h3 style="margin-bottom:10px">Sort songs</h3>' + opts.map(function (o) {
      return '<button class="setrow" data-action="set-sort" data-sort="' + o[0] + '"><span class="mid"><span class="t">' + (cur === o[0] ? '● ' : '○ ') + esc(o[1]) + '</span></span></button>';
    }).join(''));
  }
  // Renders a song list in the current global layout: rows (list) or cards (grid).
  // Stream A: the displayed list is sorted by the listSort preference.
  // jm-v192: 'Latest Releases' shows the first 100 songs right away
  // (fast to open) and loads 100 more per tap, up to the full 300.
  // App._lastList still holds all 300 so Play All queues the whole list.
  function latestListHTML() {
    var all = App._lastList || [];
    var shown = Math.min(App._latestShown || 100, all.length);
    var h = songListHTML(all.slice(0, shown), all, { showFav: true });
    if (shown < all.length) {
      h += '<button class="btn block" data-action="show-more-latest" style="margin-top:12px">Show more (' + (all.length - shown) + ' more)</button>';
    }
    return h;
  }

  function songListHTML(songs, queueList, opts) {
    var lay = App.store.get('listLayout') || 'list';
    opts = opts || {};
    songs = applyListSort(songs);
    if (lay === 'grid') {
      return '<div class="grid2">' + songs.map(function (s) { return vCard(s); }).join('') + '</div>';
    }
    return '<div class="vlist">' + songs.map(function (s) { return songRow(s, queueList, opts); }).join('') + '</div>';
  }
  function artistCard(a) {
    // No ring around the photo — plain circle only.
    return '<div class="acard"><button style="width:100%" data-singer="' + esc(a.id) + '">' +
      '<img class="acirc" loading="lazy" src="' + esc(a.thumb || '') + '" alt="" onerror="this.src=\'https://i.ytimg.com/vi/' + esc(a.av || '') + '/mqdefault.jpg\'">' +
      '<span class="n" style="display:block">' + esc(a.n) + '</span></button></div>';
  }
  function secHead(title, listRoute) {
    return '<div class="sec-head"><h2>' + esc(title) + '</h2>' +
      (listRoute ? '<button class="arrow" data-nav="' + esc(listRoute) + '" aria-label="See all">' + arrowSvg('right') + '</button>' : '') + '</div>';
  }
  function rowX(inner) { return '<div class="row-x">' + inner + '</div>'; }

  // Mix card cover: real art, not a blank maroon square. 2x2 collage of the
  // first 4 song thumbs when there are 4+, else the top song's art, else emoji.
  function mixCover(m, c) {
    var songs = (m.songs || []).map(function (id) { return c.songById(id); }).filter(Boolean);
    var thumbs = songs.slice(0, 4).map(function (s) { return thumbCard(s); });
    var inner = '';
    if (thumbs.length >= 4) {
      inner = '<span class="collage">' + thumbs.map(function (t) {
        return '<span class="cell"><img loading="lazy" src="' + esc(t) + '" alt=""></span>';
      }).join('') + '</span>';
    } else if (thumbs.length) {
      inner = '<img loading="lazy" src="' + esc(thumbs[0]) + '" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">';
    } else {
      inner = '<span class="big">' + esc(m.emoji || '♪') + '</span>';
    }
    return '<span class="mcover">' + inner + '<button class="mplay" data-action="play-mix" data-mix="' + esc(m.id) + '" aria-label="Play">▶</button></span>';
  }

  /* ---------- navigation / back rule ---------- */
  // jm-v202: in the separate JM Admin app the Admin Panel IS the home
  // screen, so swiping back there asks "Do you want to exit?" instead
  // of leaving at once — same back rule as the main app's homepage.
  App.isHome = function () { return App.route === 'home' || (window.JM_ADMIN_APP && App.route === 'admin'); };
  window.JMUI = { isHome: function () { return App.isHome(); } };

  App.go = function (hash) {
    // Contextual search: remember where the user came from when they tap
    // Search, so the search looks in that page (Settings searches settings).
    if ((hash === 'search' || hash === '#/search') && App.route !== 'search') {
      App._searchFrom = { route: App.route, arg: App.routeArg ? App.routeArg.slice() : [] };
    }
    if (location.hash === '#' + hash) { App.render(); return; }
    location.hash = hash; // hashchange -> render
  };
  App.back = function () {
    // jm-v170: back closes an open overlay first — a sheet (More menu,
    // Sleep timer, Sort, Add to playlist…), the drawer, or the exit
    // dialog — and stays on the screen you were on. Only when nothing
    // is open does it go back in history. Before this, a swipe back
    // from the Sleep timer left the song and landed on Home, because
    // the sheet is not a route and back went to the previous route.
    if (document.getElementById('sheet')) { hideSheet(); return; }
    var _dr = document.getElementById('drawer');
    if (_dr && _dr.classList.contains('open')) { hideDrawer(); return; }
    var _ex = document.getElementById('exitdlg');
    if (_ex && _ex.classList.contains('show')) { App.hideExit(); return; }
    // v1.17: the exit prompt belongs to the HOMEPAGE, not to the bottom of
    // the history stack. After Home -> X -> Home (via the nav bar) the
    // stack was deep, so back on Home went back to X instead of asking
    // "Do you want to exit?" — against the standing back rule.
    if (App.isHome()) { App.showExit(); return; }
    if (App.historyStack.length > 1) {
      App.historyStack.pop();
      App._navBack = true; // going back: restore the saved scroll position
      history.back();
    }
    else if (window.JM_ADMIN_APP) {
      // The Admin Panel is a separate page (admin.html) opened from the
      // main app's Settings, so this page's own history stack has only
      // the admin screen in it. Back here must return to the main app,
      // not ask to exit — the exit prompt belongs to the main app's
      // homepage only. Browser history has the main app behind us.
      if (history.length > 1) { history.back(); }
      else { location.href = 'index.html'; }
    }
    else {
      // The history stack was reset by a page reload (e.g., coming back
      // from admin.html), so it holds only the current screen — but the
      // browser history still has the screen before it (Home). Use the
      // browser history instead of the exit dialog, which belongs to
      // the homepage only. If there is no browser history at all, go
      // Home directly so back always lands on the music.
      if (history.length > 1) { history.back(); }
      else { App.go('home'); }
    }
  };
  App.showExit = function () { $('#exitdlg').classList.add('show'); };
  App.hideExit = function () { $('#exitdlg').classList.remove('show'); };

  function parseHash() {
    var h = (location.hash || '#/home').replace(/^#\/?/, '');
    var parts = h.split('/');
    return { route: parts[0] || 'home', arg: parts.slice(1).map(decodeURIComponent) };
  }

  // Scroll-position memory (v1.15): going INTO a screen starts at the top;
  // going BACK restores where you were — same as Bobov Friends 1.22.
  // Keyed by route; saves the vertical scroll + the sideways row scrolls.
  App._scrollPos = {}; // route key -> {top, rows:[scrollLeft,...]}
  App._currentKey = null;
  App._navBack = false;
  // Stream A (sort / multi-select): transient selection state — never persisted.
  App._selectMode = false;
  App._selected = {}; // videoId -> true, only while select mode is on
  // jm-v195: Singers page state — transient, never persisted.
  App._singersSort = 'az'; // 'az' | 'za'
  App._singersShown = 60; // first 60 singers, "Show more" loads 60 more
  App._singerSelectMode = false;
  App._selectedSingers = {}; // artistId -> true, only while select mode is on

  function saveScroll() {
    var main = $('#screen');
    if (!main || !App._currentKey) return;
    var rows = [];
    // v1.18: the genre chips row (.chips) scrolls sideways too — v1.15
    // only remembered .row-x, so the chips jumped back to the start.
    main.querySelectorAll('.row-x, .chips, .catchips, .qp-grid').forEach(function (r) { rows.push(r.scrollLeft); });
    App._scrollPos[App._currentKey] = { top: main.scrollTop, rows: rows };
  }
  function restoreScroll(key) {
    var main = $('#screen');
    var saved = App._scrollPos[key];
    if (!saved) { main.scrollTop = 0; return; }
    main.scrollTop = saved.top || 0;
    main.querySelectorAll('.row-x, .chips, .catchips, .qp-grid').forEach(function (r, i) {
      if (saved.rows && i < saved.rows.length) r.scrollLeft = saved.rows[i];
    });
  }
  // jm-v209: edge fades on every horizontal row (mixes, Recently Played,
  // Singers, genre chips, Quick Picks) — a row fades into black at an edge
  // instead of cutting cards off hard at the phone's edge. The right fade
  // shows when there is more content to the right; the left fade only once
  // the row has been scrolled, so the first card is never faded at the
  // start. Cheap: only reads scroll metrics and toggles two classes.
  function updateRowFade(r) {
    var max = r.scrollWidth - r.clientWidth;
    if (max <= 0) { r.classList.remove('fade-l'); r.classList.remove('fade-r'); return; }
    r.classList.toggle('fade-l', r.scrollLeft > 4);
    r.classList.toggle('fade-r', r.scrollLeft < max - 4);
  }
  function updateRowFades() {
    var main = $('#screen');
    if (!main) return;
    main.querySelectorAll('.row-x, .chips, .catchips, .qp-grid').forEach(updateRowFade);
  }
  App._updateRowFade = updateRowFade;
  App._updateRowFades = updateRowFades;

  App.render = function () {
    var p = parseHash();
    if (p.route !== 'search') clearRecognizeResult();
    // jm-v204: the effective Acapella Only is re-checked on every render,
    // so the Sefira / Three Weeks mode switches on or off by itself when
    // the date changes — no restart needed. Cheap (pure date math).
    try { if (App.store && App.catalog) App.catalog.acapellaOnly = App.store.acapellaEffective(); App.catalog.noAcapella = App.store.noAcapellaEffective(); } catch (e) {}
    // Admin lives ONLY in the separate JM Admin app (admin.html sets
    // window.JM_ADMIN_APP). The regular app has no admin panel at all —
    // an #/admin link there goes Home.
    if (p.route === 'admin' && !window.JM_ADMIN_APP) { location.hash = '#/home'; return; }
    // v1.24: the old drill-in settings routes (set/<section>) no longer
    // exist — Settings is one grouped page now. A stale set/ link (e.g.
    // set/changepw) redirects to it; changepw opens the inline form.
    if (p.route === 'set') {
      if (p.arg[0] === 'changepw') App._showChangePw = true;
      location.hash = '#/settings';
      return;
    }
    // Contextual search: remember where the user came from when entering
    // Search, so it searches that page (Settings searches settings).
    // Captured here (not only in App.go) so direct hash navigation and
    // the drawer also carry the context.
    if (p.route === 'search' && App.route && App.route !== 'search') {
      App._searchFrom = { route: App.route, arg: App.routeArg ? App.routeArg.slice() : [] };
    }
    App.route = p.route; App.routeArg = p.arg;
    // v1.22: entering Search starts fresh — the old query is cleared, not
    // restored, so leaving and coming back shows an empty search box.
    if (p.route === 'search') App.searchQ = '';
    // Track our own stack for the back rule (homepage = bottom).
    var key = p.route + '/' + p.arg.join('/');
    // Save where we were on the screen we are leaving.
    saveScroll();
    if (App.historyStack[App.historyStack.length - 1] !== key) App.historyStack.push(key);
    if (App.historyStack.length > 30) App.historyStack.shift();
    // No top bar anymore (the Home bar is gone) — sub-pages show a slim
    // back row instead; the back button lives there.
    var bb = $('#backbar');
    if (bb) bb.classList.toggle('show', p.route !== 'home');
    // admin.html still has its own header (title + back + search + menu):
    // keep those working there. index.html has no #title anymore, so guard.
    var titles = {
      home: 'Home', search: 'Search', library: 'Library', playlists: 'Playlists',
      favorites: 'Favorites', downloads: 'Downloads', settings: 'Settings',
      nowplaying: 'Now Playing', lyrics: 'Lyrics', queue: 'Up Next',
      singer: 'Singer', album: 'Album', list: 'Browse', eq: 'Audio & EQ',
      song: 'Song', shared: 'Shared playlist',
      sources: 'Stream sources', signin: 'Sign In', admin: 'Admin Panel',
      activity: 'Activity', playlist: 'Playlist', shared: 'Shared playlist',
      import: 'Import playlist',
      year: 'Your Year', stats: 'Your Stats', taste: 'Your Taste'
    };
    var ttl = $('#title'); if (ttl) ttl.textContent = titles[p.route] || 'Jewish Music';
    var bbtn = $('#backbtn'); if (bbtn) bbtn.classList.toggle('show', p.route !== 'home');
    // v1.20: no search or menu buttons on the Admin Panel.
    var sb = $('#searchbtn'), mb = $('#menubtn');
    if (sb) sb.classList.toggle('hide', p.route === 'admin');
    if (mb) mb.classList.toggle('hide', p.route === 'admin');
    // v1.23: Now Playing fills the screen — the mini-player pill is hidden
    // here, so the 110px bottom padding reserved for it is dropped and the
    // photo grows to fill the space instead of leaving empty room below.
    $('#screen').classList.toggle('np', p.route === 'nowplaying');
    // v1.18: the bottom nav bar is gone — the drawer holds the nav.
    // Highlight Home in the drawer when on Home, and show the account status.
    document.querySelectorAll('#drawer .drawer-item').forEach(function (b) {
      b.classList.toggle('on', b.dataset.nav === 'home' && p.route === 'home');
    });
    // Desktop sidebar: highlight the current section.
    document.querySelectorAll('#sidebar .sb-item').forEach(function (b) {
      b.classList.toggle('on', b.dataset.sb === p.route);
    });
    var acctSub = $('#drawer-acct-sub');
    if (acctSub) {
      var du = App.store.get('user');
      acctSub.textContent = du ? 'Logged in' : 'Not signed in';
      acctSub.classList.toggle('in', !!du);
      // jm-v186: the drawer account shows the PERSON — title is the
      // username (not "Account"), and the circle shows the first
      // initial (not the generic person icon). No "Admin" anywhere.
      var acctTitle = document.querySelector('#drawer .drawer-acct .d-t');
      var acctIc = document.querySelector('#drawer .drawer-acct .d-ic');
      if (acctTitle) acctTitle.textContent = du ? du.username : 'Account';
      if (acctIc) {
        if (du && du.username) {
          acctIc.textContent = du.username.charAt(0).toUpperCase();
          acctIc.classList.add('initial');
        } else {
          acctIc.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>';
          acctIc.classList.remove('initial');
        }
      }
    }
    var main = $('#screen');
    var fn = Screens[p.route] || Screens.home;
    // jm-v247: leaving Now Playing no longer destroys/recreates the web
    // YouTube player (that lost the tap gesture and iOS blocked the
    // recreated player). The player lives permanently in #yt-holder;
    // _syncYtHolder (called after render) parks it offscreen, audio
    // keeps playing while browsing.
    // Stream A: navigating to a different screen ends select mode
    // (selection is transient); a re-render of the same screen keeps it.
    if (key !== App._currentKey) {
      App._selectMode = false; App._selected = {};
      // jm-v195: singer select mode is transient too; reopening the
      // Singers page starts at the first 60 again.
      App._singerSelectMode = false; App._selectedSingers = {};
      App._singersShown = 60;
    }
    main.innerHTML = fn(p.arg);
    // jm-v209: set the row edge fades for the freshly rendered rows.
    updateRowFades();
    // jm-v208: ONE logo — the native launch logo stays up until the home
    // is drawn. Tell the shell once (first home render per cold start);
    // guarded so old APKs (no hideSplash) and plain browsers never throw.
    // If the page never gets here, the native 4s safety timer hides it.
    // jm-v212: hideSplash must wait until AFTER the browser has painted
    // the home — calling it right after innerHTML hides the splash while
    // the WebView is still black (the paint has not landed yet). Double
    // requestAnimationFrame fires after the paint; the 100ms setTimeout
    // is only a fallback for environments where rAF never fires.
    if (p.route === 'home' && !App._splashHidden) {
      App._splashHidden = true;
      var splashDone = false;
      var hideSplashAfterPaint = function () {
        if (splashDone) return;
        splashDone = true;
        try { if (window.JM && JM.hideSplash) JM.hideSplash(); } catch (e) {}
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () { requestAnimationFrame(hideSplashAfterPaint); });
        setTimeout(hideSplashAfterPaint, 100);
      } else {
        setTimeout(hideSplashAfterPaint, 0);
      }
    }
    renderSelBar();
    // Back restores the saved position; forward (and first load) starts at the top.
    // A re-render of the SAME screen (e.g. a Settings toggle) keeps the scroll
    // position instead of jumping back to the top.
    // jm-v197: restore the scroll on the next task, not synchronously.
    // Setting scrollTop right after innerHTML forces the browser to lay
    // out every skipped (content-visibility) section at once to work out
    // where to scroll — that is the ~1 second freeze when going back.
    // A setTimeout(0) lets the browser batch that layout work with the
    // paint instead of blocking, and the first frame the user sees is
    // already at the right place. (setTimeout, not rAF — jsdom never
    // fires rAF, so the scroll-restore test would fail.)
    if (App._navBack) setTimeout(function () { restoreScroll(key); updateRowFades(); }, 0);
    else if (key === App._currentKey) setTimeout(function () { restoreScroll(key); updateRowFades(); }, 0);
    else main.scrollTop = 0;
    App._navBack = false;
    App._currentKey = key;
    updateToTop();
    afterRender(p.route, p.arg);
    App.updateMiniPlayer();
    App._updateVideoBg();
    App._syncYtHolder();
  };

  function afterRender(route, arg) {
    if (route === 'nowplaying') App.renderNowPlaying(true);
    // jm-v182: the header bell lives on Home — refresh its unread dot
    // after each render so a new announcement lights it up.
    if (route === 'home') refreshNotifDot();
    // Stream F (22): a #/song/<id> link starts the song. Autoplay is
    // often blocked without a tap, so the screen always shows its own
    // Play button too — the link never lands on a dead page. Silent
    // when sign-in is required: the Play button routes to sign-in.
    if (route === 'song' && arg && arg[0]) {
      var sSong = App.catalog.songById(arg[0]);
      if (sSong && App.player && (!App.player.current || App.player.current.videoId !== sSong.videoId) &&
          !(App.store.get('requireLogin') && !App.store.get('user'))) {
        App.player.playSong(sSong, [sSong]);
      }
    }
    if (route === 'lyrics') App.renderLyrics();
    if (route === 'search') {
      var inp = $('#search-input');
      if (inp) {
        inp.value = App.searchQ;
        inp.addEventListener('input', function () {
          clearRecognizeResult();
          App.searchQ = inp.value;
          var res = $('#search-results');
          if (res) res.innerHTML = searchResultsHTML(App.searchQ);
          // jm-v243: do NOT save while typing — that filled Recent
          // searches with every prefix (Sh, Shm, Shmu...). A search is
          // saved only on Enter or when a result is tapped.
        });
        inp.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { clearRecognizeResult(); saveRecentSearch(App.searchQ); inp.blur(); }
        });
        if (App.searchQ) inp.focus();
      }
    }
    // Contextual search: jump to + highlight the setting the user picked.
    if (route === 'settings' && App._highlightSetting) {
      (function () {
        var hs = App._highlightSetting; App._highlightSetting = null;
        var el = null;
        if (hs.key) {
          el = document.querySelector('[data-setting="' + hs.key + '"]') ||
               document.querySelector('[data-setting-select="' + hs.key + '"]') ||
               document.querySelector('[data-setting-range="' + hs.key + '"]');
        }
        if (!el && hs.label) {
          var labels = document.querySelectorAll('.setting-label');
          for (var i = 0; i < labels.length; i++) {
            if (labels[i].textContent.trim() === hs.label) { el = labels[i]; break; }
          }
        }
        if (!el) return;
        var row = el.closest ? el.closest('.setting-row') : null;
        if (!row) return;
        row.classList.add('flash');
        row.scrollIntoView({ block: 'center' });
        setTimeout(function () { row.classList.remove('flash'); }, 1800);
      })();
    }
    // v1.18: Singers page search — filters the artists live as you type.
    if (route === 'list' && arg && arg[0] === 'singers') {
      refreshSingersAZ();
      var sinp = $('#singers-input');
      if (sinp) {
        sinp.addEventListener('input', function () {
          App.singersQ = sinp.value;
          App._singersShown = 60; // a new search starts at the first 60
          var sres = $('#singers-results');
          if (sres) sres.innerHTML = singersResultsHTML();
          refreshSingersAZ();
        });
      }
    }
    if (route === 'eq') bindEQ();
    if (route === 'queue') bindQueue(); // Stream C: drag + swipe on Up Next rows
    if (route === 'admin') App.bindAdmin();
    if (route === 'signin') bindSignin();
  }

  /* ---------- global click delegation ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-nav],[data-play],[data-singer],[data-album],[data-fav],[data-menu],[data-artist-menu],[data-action]');
    if (!t) return;
    if (t.dataset.artistMenu) { e.stopPropagation(); openArtistMenu(t.dataset.artistMenu); return; }
    if (t.dataset.nav) {
      e.preventDefault();
      hideSheet(); hideDrawer(); // v1.18: a drawer item must not stay open over the next screen
      var nav = t.dataset.nav.replace(/^#\/?/, '');
      // jm-v188: tapping the drawer account does NOT open Settings —
      // when signed in it just says who is signed in; only when not
      // signed in does it open Sign In.
      if (nav === 'account') { var au = App.store.get('user'); if (au) toast('Signed in as ' + au.username); else App.go('signin'); return; }
      App.go(nav); return;
    }
    if (t.dataset.play) {
      // Stream A: in select mode a tap toggles the song instead of playing it.
      if (App._selectMode) {
        var vid = t.dataset.play;
        if (App._selected[vid]) delete App._selected[vid]; else App._selected[vid] = true;
        updateSelRow(t, vid);
        updateSelBar();
        return;
      }
      hideSheet(); // a sheet (e.g. new-songs results) must not stay over the next screen
      var song = App.catalog.songById(t.dataset.play);
      if (song) {
        if (!requireLoginOk()) { App.go('signin'); return; }
        // v1.36 (#61): the player is created after the catalog loads —
        // a tap before that threw (App.player null) and the screen
        // never swapped. Say so instead of dying silently.
        if (!App.player) { toast('Still loading…'); return; }
        // v1.24: a VIDEO card plays in video mode (Videos tab, video lists).
        // jm-v169: a MUSIC card plays in audio mode. The mode used to be
        // sticky — once you had watched a video, tapping a song in Music
        // opened it in video mode too, because this line only ever set
        // video and never reset to audio. The Up Next queue keeps the
        // current mode (a video queue stays video).
        App.player.setMode(t.dataset.video ? 'video' : (App.route === 'queue' ? App.player.mode : 'audio'));
        var q = currentQueue();
        App.player.playSong(song, q.length ? q : [song]);
        if (App.route !== 'nowplaying') App.go('nowplaying');
      }
      return;
    }
    if (t.dataset.singer) {
      // jm-v195: in singer select mode a tap toggles the singer, it
      // does NOT open the singer page.
      if (App._singerSelectMode) {
        e.preventDefault();
        var sid = t.dataset.singer;
        if (App._selectedSingers[sid]) delete App._selectedSingers[sid]; else App._selectedSingers[sid] = true;
        var sr4 = $('#singers-results'); if (sr4) sr4.innerHTML = singersResultsHTML();
        return;
      }
      hideSheet(); App.go('singer/' + encodeURIComponent(t.dataset.singer)); return;
    }
    if (t.dataset.album) { hideSheet(); var av = t.dataset.album, sl = av.indexOf('/'); App.go('album/' + encodeURIComponent(av.slice(0, sl)) + '/' + encodeURIComponent(av.slice(sl + 1))); return; }
    if (t.dataset.fav) {
      e.stopPropagation();
      var on = App.store.toggleFav(t.dataset.fav);
      t.classList.toggle('on', on);
      // v1.18: the heart is a drawn SVG now — re-render it so the fill
      // flips (outline ↔ filled) when tapped.
      t.innerHTML = heartSvg(on, t.classList.contains('roundbtn') ? 22 : 20);
      if (t.classList.contains('roundbtn')) t.style.color = on ? 'var(--pink)' : 'var(--accent-text)';
      toast(on ? 'Added to Favorites' : 'Removed from Favorites');
      App.syncSoon();
      // v1.17: on the Favorites screen the row itself must disappear
      // when unfavorited — the old code left it visible until the next
      // navigation. Other screens just flip the heart.
      if (App.route === 'favorites') App.render();
      return;
    }
    if (t.dataset.menu) { e.stopPropagation(); openSongMenu(t.dataset.menu); return; }
    if (t.dataset.action) { handleAction(t.dataset.action, t.dataset); return; }
  });

  function currentQueue() {
    // The queue for "play" taps: the list currently on screen, if we know it.
    return App._lastList || [];
  }

  function openSongMenu(videoId) {
    var song = App.catalog.songById(videoId);
    if (!song) return;
    showSheet('<h3 style="margin-bottom:6px">' + esc(song.title) + '</h3>' +
      '<div style="color:var(--muted);margin-bottom:12px">' + esc(song.artist) + '</div>' +
      '<button class="setrow" data-action="fav" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">' + heartSvg(App.store.isFav(videoId), 18) + ' ' + (App.store.isFav(videoId) ? 'Remove from Favorites' : 'Add to Favorites') + '</span></span></button>' +
      '<button class="setrow" data-action="play-next" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">▶ Play next</span></span></button>' +
      '<button class="setrow" data-action="add-to-queue" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">＋ Add to queue</span></span></button>' +
      '<button class="setrow" data-action="share" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">↗ Share</span></span></button>' +
      '<button class="setrow" data-action="share-card" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">▦ Share as card</span></span></button>' +
      '<button class=\"setrow\" data-action=\"save-file\" data-song=\"' + esc(videoId) + '\"><span class=\"mid\"><span class=\"t\">⬇ Save file</span></span></button>' +
      '<button class=\"setrow\" data-action=\"share-file\" data-song=\"' + esc(videoId) + '\"><span class=\"mid\"><span class=\"t\">⬇ Share file</span></span></button>' +
      '<button class="setrow" data-action="download" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">' + downloadSvg(18) + ' Download for offline</span></span></button>' +
      '<button class="setrow" data-action="add-to-playlist-pick" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">' + playlistAddSvg(18) + ' Add to playlist</span></span></button>');
  }

  // Add-to-playlist picker: his playlists, plus a New playlist row.
  // Opened from a song's ⋮ menu and from the Now Playing More menu.
  function openAddToPlaylistPicker(videoId) {
    var song = App.catalog.songById(videoId);
    if (!song) return;
    var pls = App.store.get('playlists');
    var items = pls.map(function (p) { return '<button class="setrow" data-action="add-to-playlist" data-pl="' + esc(p.id) + '" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">▤ ' + esc(p.name) + ' <span style="color:var(--muted)">(' + p.songs.length + ')</span></span></span></button>'; }).join('');
    showSheet('<h3 style="margin-bottom:6px">Add to playlist</h3>' +
      '<div style="color:var(--muted);margin-bottom:12px">' + esc(song.title) + ' — ' + esc(song.artist) + '</div>' +
      (items || '<div class="empty" style="padding:16px">No playlists yet — create one below.</div>') +
      '<button class="setrow" data-action="new-playlist" data-song="' + esc(videoId) + '"><span class="mid"><span class="t">＋ New playlist with this song</span></span></button>');
  }

  // Stream A: multi-select bottom bar + helpers. Selection is transient
  // (in-memory only); leaving the list screen clears it (see App.render).
  function selCount() { return Object.keys(App._selected).length; }
  function updateSelRow(t, vid) {
    var on = !!App._selected[vid];
    var row = t.closest ? t.closest('.songrow') : null;
    if (row) {
      row.classList.toggle('sel', on);
      var sb = row.querySelector('.selbox');
      if (sb) { sb.classList.toggle('on', on); sb.textContent = on ? '✓' : ''; }
      return;
    }
    var card = t.closest ? t.closest('.vcard,.mediacard') : null;
    if (card) {
      card.classList.toggle('sel', on);
      var sb2 = card.querySelector('.selbox');
      if (sb2) { sb2.classList.toggle('on', on); sb2.textContent = on ? '✓' : ''; }
    }
  }
  function updateSelBar() {
    var c = document.getElementById('sel-count');
    if (c) c.textContent = selCount() + ' selected';
  }
  function renderSelBar() {
    var old = document.getElementById('selbar');
    if (old) old.remove();
    if (!App._selectMode) return;
    var d = document.createElement('div');
    d.id = 'selbar';
    // No Download button on the web — downloads are native-only, so a
    // dead button must never appear (the Downloads screen says so too).
    d.innerHTML = '<span id="sel-count">' + selCount() + ' selected</span>' +
      '<button class="btn-outline" data-action="select-all">Select all</button>' +
      '<button class="btn-gold" data-action="add-selected-to-playlist">＋ Playlist</button>' +
      (App.player && App.player.native ? '<button class="btn-gold" data-action="download-selected">⬇ Download</button>' : '') +
      '<button class="btn ghost" data-action="toggle-select">Done</button>';
    document.getElementById('app').appendChild(d);
  }
  // Playlist picker for the selected songs — same list as the single-song
  // picker, but each row adds ALL selected songs.
  function openMultiPlaylistPicker() {
    var ids = Object.keys(App._selected);
    if (!ids.length) { toast('Select some songs first'); return; }
    var pls = App.store.get('playlists');
    var items = pls.map(function (p) { return '<button class="setrow" data-action="add-selected-to-pl" data-pl="' + esc(p.id) + '"><span class="mid"><span class="t">▤ ' + esc(p.name) + ' <span style="color:var(--muted)">(' + p.songs.length + ')</span></span></span></button>'; }).join('');
    showSheet('<h3 style="margin-bottom:6px">Add ' + ids.length + ' song' + (ids.length === 1 ? '' : 's') + ' to playlist</h3>' +
      (items || '<div class="empty" style="padding:16px">No playlists yet — create one below.</div>') +
      '<button class="setrow" data-action="new-playlist-selected"><span class="mid"><span class="t">＋ New playlist with these songs</span></span></button>');
  }
  function exitSelectMode() {
    App._selectMode = false; App._selected = {};
    var b = document.getElementById('selbar'); if (b) b.remove();
  }

  function showSheet(html) {
    hideSheet();
    var d = document.createElement('div');
    d.id = 'sheet';
    d.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,.6);z-index:80;display:flex;align-items:flex-end;justify-content:center';
    d.innerHTML = '<div style="background:var(--card2);border-radius:22px 22px 0 0;width:100%;max-width:560px;max-height:75%;overflow-y:auto;padding:18px 16px calc(20px + env(safe-area-inset-bottom))">' + html +
      '<button class="btn ghost block" data-action="close-sheet">Close</button></div>';
    // jm-v189: same as showCentered — ignore backdrop taps for a
    // moment after opening so the opening tap can't close it again.
    var openedAt = Date.now();
    d.addEventListener('click', function (e) { if (e.target === d && Date.now() - openedAt > 500) hideSheet(); });
    document.getElementById('app').appendChild(d);
  }
  function hideSheet() { var s = $('#sheet'); if (s) s.remove(); }
  /* ---------- Centered modal (jm-v183) ----------
     Same as a sheet but the card sits in the MIDDLE of the screen
     (rounded on all corners), not docked to the bottom. The
     notifications inbox uses this — he wants it in the middle.
     Reuses #sheet so Close / backdrop-tap / hideSheet() all work. */
  function showCentered(html) {
    hideSheet();
    var d = document.createElement('div');
    d.id = 'sheet';
    d.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,.6);z-index:80;display:flex;align-items:center;justify-content:center;padding:20px';
    d.innerHTML = '<div style="background:var(--card2);border-radius:22px;width:100%;max-width:560px;max-height:75%;overflow-y:auto;padding:18px 16px calc(20px + env(safe-area-inset-bottom))">' + html +
      '<button class="btn ghost block" data-action="close-sheet">Close</button></div>';
    // jm-v189: ignore backdrop taps for a moment after opening — on
    // a phone the tap that opened the box can land on the backdrop
    // underneath it and close it again right away (a blink).
    var openedAt = Date.now();
    d.addEventListener('click', function (e) { if (e.target === d && Date.now() - openedAt > 500) hideSheet(); });
    document.getElementById('app').appendChild(d);
  }

  /* ---------- Notifications inbox (jm-v182) ----------
     Bell in the header. Receive-only: it lists the announcements
     from the public.notifications table (newest first). He does not
     send from here — the admin posts one by saving a banner (see
     admin-save-banner), which also drops a row in the table.
     The gold dot on the bell means there is something newer than
     the last time he opened the inbox; opening it marks all read.
     Falls back to the current home banner when the table is empty
     or unreachable, so the bell is never an empty page. */
  function notifDate(iso) {
    try { var d = new Date(iso); if (isNaN(d)) return ''; return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
  }
  function openNotifications() {
    var seen = App.store.get('notifSeenAt') || 0;
    showCentered('<h2 style="margin:2px 0 12px">Notifications</h2><div id="notif-list"><div style="color:var(--muted);padding:8px 0">Loading…</div></div>');
    // jm-v187: the inbox must never stick on "Loading…". If the
    // notifications API is missing (stale api.js) or the request
    // fails, fall back to the home banner / welcome message instead.
    function renderNotifs(rows) {
      var list = document.getElementById('notif-list');
      if (!list) return;
      var items = (rows || []).slice();
      if (!items.length) {
        var b = App.store.get('banner');
        if (b) items = [{ title: 'Announcement', body: b, created_at: new Date().toISOString() }];
      }
      if (!items.length) items = [{ title: 'Welcome to Jewish Music', body: 'New songs and mixes are added all the time — check back here for announcements.', created_at: new Date().toISOString() }];
      list.innerHTML = items.map(function (n) {
        var unread = n.created_at && new Date(n.created_at).getTime() > seen;
        return '<div style="padding:12px 2px;border-top:1px solid var(--line)"><div style="display:flex;gap:8px;align-items:baseline"><b style="flex:1">' + esc(n.title || 'Announcement') + '</b><span style="color:var(--muted);font-size:12px;white-space:nowrap">' + esc(notifDate(n.created_at)) + '</span></div>' +
          '<div style="color:var(--text);opacity:.85;line-height:1.55;margin-top:4px">' + esc(n.body || '') + '</div>' +
          (unread ? '<div style="color:var(--accent-bright);font-size:12px;font-weight:700;margin-top:4px">New</div>' : '') + '</div>';
      }).join('');
      App.store.set('notifSeenAt', Date.now());
      refreshNotifDot(0);
    }
    var done = false;
    function finish(rows) { if (!done) { done = true; renderNotifs(rows); } }
    // If anything goes wrong (or it takes too long), show the fallback.
    setTimeout(function () { finish(null); }, 4000);
    try {
      if (App.api && typeof App.api.getNotifications === 'function') {
        App.api.getNotifications().then(function (rows) { finish(rows); }).catch(function () { finish(null); });
      } else {
        finish(null);
      }
    } catch (e) { finish(null); }
  }
  function refreshNotifDot(unreadCount) {
    var dot = document.getElementById('notif-dot');
    if (!dot) return;
    if (unreadCount === undefined) {
      App.api.getNotifications().then(function (rows) {
        var seen = App.store.get('notifSeenAt') || 0;
        var n = (rows || []).filter(function (r) { return r.created_at && new Date(r.created_at).getTime() > seen; }).length;
        refreshNotifDot(n);
      }).catch(function () {});
      return;
    }
    dot.style.display = unreadCount > 0 ? 'block' : 'none';
  }
  // Move the gold "on" highlight to the picked option inside the open
  // sheet. renderNowPlaying() rebuilds the Now Playing screen, not the
  // sheet, so without this the highlight stayed stuck on the old option
  // (quality, speed, sleep timer all had it) even though the pick itself
  // had already taken effect.
  function markSheetOption(action, attr, value) {
    var sh = document.getElementById('sheet');
    if (!sh) return;
    sh.querySelectorAll('[data-action="' + action + '"]').forEach(function (b) {
      b.classList.toggle('on', String(b.getAttribute(attr)) === String(value));
    });
  }
  // Sleep timer sheet — shared by the Now Playing moon button and the
  // Settings-search result (Sleep Timer is not a Settings row).
  function openSleepMenu() {
    // v1.24: "End of current song" (min -1) joins the minute options.
    showSheet('<h3 style="margin-bottom:10px">Sleep timer</h3><div class="sleepopts">' +
      [0, 15, 30, 45, 60, 90].map(function (m) {
        return '<button class="' + (App.store.get('sleepTimer') === m ? 'on' : '') + '" data-action="sleep" data-min="' + m + '">' + (m === 0 ? 'Off' : m + ' min') + '</button>';
      }).join('') +
      '<button class="' + (App.store.get('sleepTimer') === -1 ? 'on' : '') + '" data-action="sleep" data-min="-1">End of current song</button></div>');
  }
  // jm-v215: speed picker for the tools-row speed button (the speed
  // section left the More menu). Tapping a speed reuses the 'speed'
  // action, which re-renders Now Playing so the 1× label updates.
  function openSpeedMenu() {
    showSheet('<h3 style="margin-bottom:10px">Playback speed</h3><div class="sleepopts">' +
      [0.75, 1, 1.25, 1.5].map(function (v) {
        return '<button class="' + (App.store.get('playbackSpeed') === v ? 'on' : '') + '" data-action="speed" data-v="' + v + '">' + v + '×</button>';
      }).join('') + '</div>');
  }

  // v1.18: side drawer (replaces the bottom nav bar). Opened by the
  // hamburger; closes when an item is tapped, the backdrop is tapped,
  // or the hamburger is tapped again. Must never stay open over the
  // next screen (same rule as the More sheet).
  function openDrawer() {
    var dr = $('#drawer'), bd = $('#drawer-backdrop');
    if (dr) dr.classList.add('open');
    if (bd) bd.classList.add('show');
  }
  function hideDrawer() {
    var dr = $('#drawer'), bd = $('#drawer-backdrop');
    if (dr) dr.classList.remove('open');
    if (bd) bd.classList.remove('show');
  }
  App.openDrawer = openDrawer;
  App.closeDrawer = hideDrawer;

  // v1.18: back-to-top arrow on all long lists. Shows once the screen
  // has scrolled down; tapping it jumps straight back to the top.
  function updateToTop() {
    var main = $('#screen'), btn = $('#totop');
    if (!main || !btn) return;
    btn.classList.toggle('show', main.scrollTop > 300);
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); document.body.removeChild(ta);
      toast('Link copied — send it to a friend');
    } catch (e) { toast('Could not copy the link'); }
  }

  // --- playlist import matching (Screens.import) ---
  function normStr(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function matchImportLine(line) {
    line = (line || '').trim();
    if (!line) return null;
    var m = line.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
    if (m) {
      var byId = App.catalog.songById(m[1]);
      if (byId) return { song: byId, how: 'link' };
    }
    // "Artist - Title" or just "Title". catalog.search respects the
    // women's-voices filter, hidden songs/artists and Acapella Only.
    var artist = '', title = line;
    var dash = line.split(/\s[-–—]\s/);
    if (dash.length >= 2) { artist = dash[0].trim(); title = dash.slice(1).join(' - ').trim(); }
    if (!title) return null;
    var vf = App.store.get('voiceFilter'), hid = App.store.get('hiddenSongs'), hidA = App.store.get('hiddenArtists');
    var cands = App.catalog.search(title, vf, hid, hidA);
    var nt = normStr(title), na = normStr(artist);
    for (var i = 0; i < cands.length; i++) {
      var s = cands[i];
      if (normStr(s.title) === nt && (!na || normStr(s.artist) === na || normStr(s.artist).indexOf(na) !== -1 || na.indexOf(normStr(s.artist)) !== -1)) return { song: s, how: 'title' };
    }
    // Fallback: first search hit whose title contains the typed title.
    for (var j = 0; j < cands.length; j++) {
      if (nt.length >= 3 && normStr(cands[j].title).indexOf(nt) !== -1) return { song: cands[j], how: 'title' };
    }
    return null;
  }
  function runImportMatch(lines) {
    var matched = [], missed = [];
    (lines || []).forEach(function (ln) {
      ln = (ln || '').trim();
      if (!ln || /^#/.test(ln)) return; // blank lines + .m3u #EXTINF comments
      var r = matchImportLine(ln);
      if (r && matched.indexOf(r.song) === -1) matched.push(r.song);
      else if (!r) missed.push(ln);
    });
    App._importPending = matched;
    var box = $('#import-results');
    if (!box) return;
    var h = '<div class="group"><h3>Matched ' + matched.length + ' of ' + (matched.length + missed.length) + '</h3>';
    if (matched.length) h += '<div class="vlist">' + matched.map(function (s) { return songRow(s, matched, {}); }).join('') + '</div>';
    if (missed.length) h += '<div style="color:var(--muted);margin-top:10px;line-height:1.6">Could not find:<br>' + missed.map(function (mm) { return '• ' + esc(mm); }).join('<br>') + '</div>';
    h += '</div>';
    if (matched.length) h += '<button class="btn block" data-action="import-create">Create playlist with ' + matched.length + ' song' + (matched.length === 1 ? '' : 's') + '</button>';
    box.innerHTML = h;
    box.scrollIntoView();
  }

  function handleAction(action, d) {
    if (action === 'toggle-drawer') { var dr = $('#drawer'); if (dr && dr.classList.contains('open')) hideDrawer(); else openDrawer(); return; }
    if (action === 'open-notifications') { openNotifications(); return; }
    if (action === 'close-sheet') { hideSheet(); return; }
    // jm-v192: 'Latest Releases' "Show more" — reveal 100 more songs
    // in place (no full re-render, so the scroll position stays).
    if (action === 'show-more-latest') {
      var allL = App._lastList || [];
      App._latestShown = Math.min((App._latestShown || 100) + 100, allL.length);
      var boxL = document.getElementById('latest-list');
      if (boxL) boxL.innerHTML = latestListHTML();
      return;
    }
    if (action === 'fav') {
      var on = App.store.toggleFav(d.song);
      toast(on ? 'Added to Favorites' : 'Removed from Favorites'); hideSheet(); App.syncSoon(); App.render(); return;
    }
    if (action === 'share') {
      // Stream F (22): a Jewish Music link — opens the web app on this
      // song and plays it, instead of a plain YouTube link.
      var song = App.catalog.songById(d.song);
      shareLinkOrCopy(song ? song.title : 'Jewish Music', song ? (song.title + ' — ' + song.artist) : '', songShareLink(d.song));
      hideSheet(); return;
    }
    if (action === 'save-file') {
      // v1.11: save the real audio/video file to Downloads (real file, can be
      // moved to an SD card). Saves in the current Audio/Video mode.
      var s = App.catalog.songById(d.song) || App.player.current;
      if (!s) { toast('Nothing to save'); hideSheet(); return; }
      // Stream F (20): storage guardrail — never use the last 500 MB.
      var sVid = App.player.mode === 'video';
      App.player.checkStorageForDownload(App.player.estimateDownloadBytes(s, sVid)).then(function (ok) {
        if (!ok) { toast('Not enough space — keeping 500 MB free'); return; }
        toast('Saving file…');
        App.player.saveFile(s, sVid);
      });
      hideSheet(); return;
    }
    if (action === 'share-file') {
      // v1.24: share the saved .m4a/.mp4 file via the Android share sheet
      // (the native bridge saves it first if it is not saved yet). On
      // the website there is no bridge, so it says so instead of
      // doing nothing.
      var sf = App.catalog.songById(d.song) || App.player.current;
      if (!sf) { toast('Nothing to share'); hideSheet(); return; }
      var hasShareBridge = false;
      try { hasShareBridge = !!(window.JM && typeof window.JM.shareSavedFile === 'function'); } catch (e) {}
      if (hasShareBridge) {
        try { window.JM.shareSavedFile(sf.videoId, sf.title || '', sf.artist || '', App.player.mode === 'video'); } catch (e) { toast('Could not share the file.'); }
      } else {
        toast('Sharing a file works in the Android app.');
      }
      hideSheet(); return;
    }
    if (action === 'play-next') {
      // v1.16: REAL play-next — the old code only showed a toast and
      // queued nothing. Inserts after the current track (JS + native).
      var sNext = App.catalog.songById(d.song);
      if (!sNext) { toast('Song not found'); hideSheet(); return; }
      App.player.playNext(sNext);
      toast('Will play next: ' + sNext.title); hideSheet(); return;
    }
    if (action === 'add-to-queue') {
      // Stream C: "Add to queue" — append to the end of Up Next (JS +
      // web shim queues; the native queue is rebuilt). If nothing is
      // playing yet, it just plays.
      var sAdd = App.catalog.songById(d.song);
      if (!sAdd) { toast('Song not found'); hideSheet(); return; }
      App.player.addToQueue(sAdd);
      toast('Added to Up Next: ' + sAdd.title); hideSheet(); return;
    }
    if (action === 'download') {
      // v1.16: offline download — the feature existed natively but no
      // button anywhere called it, so nothing could ever be downloaded.
      var sDl = App.catalog.songById(d.song) || App.player.current;
      if (!sDl) { toast('Nothing to download'); hideSheet(); return; }
      var alDl = App.store.get('adminLocks') || {};
      if (alDl.downloads) { toast('Downloads are blocked for your account'); hideSheet(); return; }
      if (!App.player.native) { toast('Downloading works in the Android app'); hideSheet(); return; }
      if (App.store.isDownloaded(sDl.videoId)) { toast('Already downloaded'); hideSheet(); return; }
      // Stream F (20): storage guardrail — never use the last 500 MB.
      App.player.checkStorageForDownload(App.player.estimateDownloadBytes(sDl, false)).then(function (ok) {
        if (!ok) { toast('Not enough space — keeping 500 MB free'); return; }
        toast('Downloading for offline…');
        App.player.download(sDl);
      });
      hideSheet(); return;
    }
    if (action === 'share-card') {
      // Stream F (23): one-tap share card for a song.
      var sCard = App.catalog.songById(d.song) || App.player.current;
      if (!sCard) { toast('Nothing to share'); hideSheet(); return; }
      hideSheet();
      shareSongCard(sCard);
      return;
    }
    if (action === 'share-playing') {
      // Stream F (24): copy a link to what is playing right now.
      var cur = App.player.current;
      if (!cur) { toast('Nothing playing'); hideSheet(); return; }
      hideSheet();
      var curl = songShareLink(cur.videoId);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(curl).then(function () { toast('Link copied'); }).catch(function () { shareLinkOrCopy(cur.title || 'Jewish Music', (cur.title || '') + (cur.artist ? ' — ' + cur.artist : ''), curl); });
      } else {
        shareLinkOrCopy(cur.title || 'Jewish Music', (cur.title || '') + (cur.artist ? ' — ' + cur.artist : ''), curl);
      }
      return;
    }
    if (action === 'share-queue') {
      // Stream F (25): share the whole queue as one #/shared/<ids> link.
      var q = App.player.queue || [];
      if (!q.length) { toast('Nothing queued to share'); return; }
      var ids = q.map(function (s) { return s.videoId; }).filter(Boolean);
      if (!ids.length) { toast('Nothing queued to share'); return; }
      shareLinkOrCopy('Jewish Music — Up Next', ids.length + ' songs shared from Jewish Music', queueShareLink(ids));
      return;
    }
    if (action === 'share-playlist-card') {
      // Stream F (23): one-tap share card for a playlist.
      var pl = App.store.playlist(d.pl);
      if (!pl) { toast('Playlist not found'); return; }
      sharePlaylistCard(pl);
      return;
    }
    if (action === 'download-all') {
      // Stream F (20) + Stream B (5), reconciled: download every song
      // in the current list (App._lastList — the playlist or album on
      // screen), guarded by the 500 MB storage reserve for the whole
      // batch. Native only; the button is hidden on the web.
      var list = App._lastList || [];
      if (!list.length) { toast('Nothing to download here yet'); return; }
      var alDl = App.store.get('adminLocks') || {};
      if (alDl.downloads) { toast('Downloads are blocked for your account'); return; }
      if (!App.player.native) { toast('Downloading works in the Android app'); return; }
      var todo = list.filter(function (s) { return s && !App.store.isDownloaded(s.videoId); });
      if (!todo.length) { toast('Already downloaded'); return; }
      var total = 0;
      todo.forEach(function (s) { total += App.player.estimateDownloadBytes(s, false); });
      App.player.checkStorageForDownload(total).then(function (ok) {
        if (!ok) { toast('Not enough space — keeping 500 MB free'); return; }
        toast('Downloading ' + todo.length + ' songs for offline…');
        todo.forEach(function (s) { App.player.download(s); });
      });
      return;
    }
    if (action === 'new-playlist') {
      var p = App.store.createPlaylist('My Playlist ' + (App.store.get('playlists').length + 1));
      App.store.addToPlaylist(p.id, d.song);
      toast('Added to ' + p.name); hideSheet(); App.render(); return;
    }
    if (action === 'add-to-playlist') {
      App.store.addToPlaylist(d.pl, d.song);
      toast('Added to playlist'); hideSheet(); App.syncSoon(); return;
    }
    if (action === 'add-to-playlist-pick') {
      openAddToPlaylistPicker(d.song);
      return;
    }
    if (action === 'share-playlist') {
      var p3 = App.store.playlist(d.pl);
      if (!p3 || !p3.songs.length) { toast('Nothing to share yet'); return; }
      var base = (location.protocol === 'file:' || !location.href || location.href.indexOf('http') !== 0)
        ? 'https://jewish-music.github.io/jewish-music/'
        : location.href.split('#')[0];
      var link = base + '#/shared/' + p3.songs.join(',');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () { toast('Link copied — send it to a friend'); }, function () { fallbackCopy(link); });
      } else fallbackCopy(link);
      return;
    }
    if (action === 'import-match') {
      var lines = (($('#import-lines') || {}).value || '').split('\n');
      runImportMatch(lines);
      return;
    }
    if (action === 'import-create') {
      var pend = App._importPending || [];
      if (!pend.length) { toast('Nothing matched to import'); return; }
      var nm = (($('#import-name') || {}).value || '').trim() || 'Imported playlist';
      var p2 = App.store.createPlaylist(nm);
      pend.forEach(function (s) { App.store.addToPlaylist(p2.id, s.videoId); });
      App._importPending = null;
      toast('Imported ' + pend.length + ' songs into ' + nm);
      App.syncSoon(); App.go('playlist/' + p2.id); return;
    }
    if (action === 'create-playlist') {
      var name = ($('#new-pl-name') || {}).value || '';
      if (!name.trim()) { toast('Give the playlist a name'); return; }
      App.store.createPlaylist(name.trim());
      toast('Playlist created'); App.syncSoon(); App.render(); return;
    }
    if (action === 'delete-playlist') {
      // #25: one tap used to permanently delete a whole playlist — the
      // red button sits at the bottom of every playlist page. Confirm.
      if (!window.confirm('Delete this playlist?')) return;
      App.store.deletePlaylist(d.pl); toast('Playlist deleted'); App.syncSoon(); App.render(); return;
    }
    if (action === 'export-playlists') {
      // v1.16: in the APK a blob-URL download does nothing (the WebView
      // has no DownloadListener), so export through the bridge instead —
      // the real JSON file lands in Downloads. Web keeps the blob path.
      if (App.player.native) {
        var saved = App.player._call('saveTextFile', ['jewish-music-playlists.json', App.store.exportPlaylists(), 'application/json']);
        toast(saved ? 'Playlists exported to Downloads: ' + saved : 'Could not export playlists');
        return;
      }
      var blob = new Blob([App.store.exportPlaylists()], { type: 'application/json' });
      // v1.17: guard the blob path — if createObjectURL is unavailable the
      // old code threw an uncaught TypeError.
      try {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'jewish-music-playlists.json'; a.click();
        toast('Playlists exported');
      } catch (e) { toast('Could not export playlists'); }
      return;
    }
    if (action === 'sleep') {
      var smin = parseInt(d.min, 10);
      if (isNaN(smin)) smin = 0;
      App.player.setSleepTimer(smin); markSheetOption('sleep', 'data-min', smin); App.renderNowPlaying();
      toast(smin === 0 ? 'Sleep timer off' : (smin === -1 ? 'Sleep timer: end of current song' : 'Sleep timer: ' + smin + ' min'));
      return;
    }
    if (action === 'dismiss-update') { App._updateDismissed = true; App.render(); return; }
    if (action === 'play-all') {
      // v1.24 (Task N): Play All on a vertical list — plays App._lastList
      // (the list the screen just set) from the top.
      var list = App._lastList || [];
      if (!list.length) { toast('Nothing to play here yet'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; } // v1.36 (#61)
      App.player.playSong(list[0], list);
      App.go('nowplaying'); return;
    }
    if (action === 'shuffle-list') {
      // Shuffle the current list (App._lastList) and play it.
      var shList = App._lastList || [];
      if (!shList.length) { toast('Nothing to play here yet'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; } // v1.36 (#61)
      var sh2 = freshShuffle(shList, 'list:' + shList.length + ':' + (shList[0] ? shList[0].videoId : ''));
      App._lastList = sh2;
      App.player.playMix(sh2);
      App.go('nowplaying'); return;
    }
    if (action === 'shuffle-mix') {
      // jm-v238: Shuffle on a selection/mix draws fresh random songs
      // from the mix's FULL pool (Party/DJ/etc. show only 30), not a
      // reorder of the same 30 shown.
      var smix = (App._mixes || []).filter(function (m) { return m.id === d.mix; })[0];
      var poolIds = smix ? (smix.pool && smix.pool.length ? smix.pool : smix.songs) : null;
      var poolSongs = poolIds ? poolIds.map(function (id) { return App.catalog.songById(id); }).filter(Boolean) : (App._lastList || []);
      if (!poolSongs.length) { toast('Nothing to play here yet'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; }
      var shMix = freshShuffle(poolSongs, 'mix:' + d.mix);
      App._lastList = shMix;
      App.player.playMix(shMix);
      App.go('nowplaying'); return;
    }
    if (action === 'toggle-layout') {
      // Switch list pages between Tab's row layout and the card grid.
      var cur = App.store.get('listLayout') || 'list';
      var next = cur === 'list' ? 'grid' : 'list';
      App.store.set('listLayout', next);
      toast(next === 'list' ? 'List layout' : 'Grid layout');
      App.render(); return;
    }
    // Stream A: sort + multi-select actions.
    if (action === 'sort-menu') { openSortMenu(); return; }
    if (action === 'set-sort') {
      App.store.set('listSort', d.sort || 'default');
      hideSheet(); App.render(); return;
    }
    if (action === 'toggle-select') {
      App._selectMode = !App._selectMode;
      if (!App._selectMode) App._selected = {};
      App.render(); return;
    }
    if (action === 'select-all') {
      var all = App._lastList || [];
      if (!all.length) { toast('Nothing to select here'); return; }
      all.forEach(function (s) { App._selected[s.videoId] = true; });
      App.render(); return;
    }
    if (action === 'add-selected-to-playlist') { openMultiPlaylistPicker(); return; }
    if (action === 'add-selected-to-pl') {
      var sids = Object.keys(App._selected);
      if (!sids.length) { toast('Select some songs first'); hideSheet(); return; }
      sids.forEach(function (id) { App.store.addToPlaylist(d.pl, id); });
      var pl = App.store.playlist(d.pl);
      toast(sids.length + ' song' + (sids.length === 1 ? '' : 's') + ' added to ' + (pl ? pl.name : 'playlist'));
      hideSheet(); exitSelectMode(); App.syncSoon(); App.render(); return;
    }
    if (action === 'new-playlist-selected') {
      var nids = Object.keys(App._selected);
      if (!nids.length) { toast('Select some songs first'); hideSheet(); return; }
      var np = App.store.createPlaylist('My Playlist ' + (App.store.get('playlists').length + 1));
      nids.forEach(function (id) { App.store.addToPlaylist(np.id, id); });
      toast(nids.length + ' song' + (nids.length === 1 ? '' : 's') + ' added to ' + np.name);
      hideSheet(); exitSelectMode(); App.syncSoon(); App.render(); return;
    }
    if (action === 'download-selected') {
      var dids = Object.keys(App._selected);
      if (!dids.length) { toast('Select some songs first'); return; }
      if (!App.player.native) { toast('Downloading works in the Android app'); return; }
      var alD = App.store.get('adminLocks') || {};
      if (alD.downloads) { toast('Downloads are blocked for your account'); return; }
      var n = 0;
      dids.forEach(function (id) {
        if (App.store.isDownloaded(id)) return;
        var s = App.catalog.songById(id);
        if (s) { App.player.download(s); n++; }
      });
      toast(n ? ('Downloading ' + n + ' song' + (n === 1 ? '' : 's') + ' for offline…') : 'Already downloaded');
      exitSelectMode(); App.render(); return;
    }
    if (action === 'play-artist') {
      // jm-v227: Play on a singer's page — plays THIS singer's songs in
      // order from the top. The old Play used the generic play-all,
      // which plays App._lastList — a global any page can overwrite —
      // so it could play other singers' songs instead.
      var pSongs = App.catalog.artistSongs(d.artist);
      if (!pSongs.length) { toast('No songs for this singer'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; } // v1.36 (#61)
      App._lastList = pSongs;
      App.player.playSong(pSongs[0], pSongs);
      App.go('nowplaying'); return;
    }
    if (action === 'shuffle-artist') {
      // v1.24 (Task N): Shuffle on the artist page.
      var shSongs = App.catalog.artistSongs(d.artist);
      if (!shSongs.length) { toast('No songs for this singer'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; } // v1.36 (#61)
      var sh = freshShuffle(shSongs, 'artist:' + d.artist);
      App._lastList = sh;
      App.player.playMix(sh);
      App.go('nowplaying'); return;
    }
    if (action === 'seek-back-10' || action === 'seek-fwd-10') {
      var pos = App.player.position || 0;
      var dur = App.player.duration || 0;
      var np = pos + (action === 'seek-back-10' ? -10 : 10);
      var target = Math.max(0, dur ? Math.min(dur, np) : np);
      if (!castSeek(target)) App.player.seekTo(target);
      App.renderNowPlaying(); return;
    }
    if (action === 'lyric-seek') {
      // v1.24 (Task N): tap a lyric line to jump to it — synced lyrics
      // only; plain lyrics have no line times (no-op + toast).
      if (!App._lyrics || App._lyrics.kind !== 'synced') { toast('These lyrics have no timing to jump to'); return; }
      if (!castSeek(parseFloat(d.t) || 0)) App.player.seekTo(parseFloat(d.t) || 0);
      return;
    }
    if (action === 'remove-from-queue') {
      // v1.24 (Task N): ✕ on an Up Next row.
      var qi = parseInt(d.idx, 10);
      if (isNaN(qi)) return;
      if (App.player.removeFromQueue(qi)) { toast('Removed from Up Next'); App.render(); }
      return;
    }
    if (action === 'move-in-queue') {
      // Stream C: ▲▼ on an Up Next row — move the song one step up/down.
      var mi = parseInt(d.idx, 10), dir = parseInt(d.dir, 10);
      if (isNaN(mi) || (dir !== -1 && dir !== 1)) return;
      if (App.player.moveInQueue(mi, mi + dir)) App.render();
      return;
    }
    if (action === 'queue-add-rec') {
      // Stream C: "＋ Add" on a queue recommendation — append it to
      // Up Next. The screen re-renders, so the added song drops out of
      // the recommendations (it is in the queue now).
      var sRec = App.catalog.songById(d.song);
      if (!sRec) return;
      App.player.addToQueue(sRec);
      toast('Added to Up Next: ' + sRec.title);
      App.render(); return;
    }
    if (action === 'quality') { App.player.setVideoQuality(d.q); markSheetOption('quality', 'data-q', d.q); var qb = document.querySelector('.qbadge'); if (qb) qb.textContent = '⚙ ' + d.q; App.renderNowPlaying(); toast('Quality: ' + d.q); return; }
    if (action === 'speed') { App.player.setSpeed(parseFloat(d.v)); markSheetOption('speed', 'data-v', d.v); App.renderNowPlaying(); toast('Speed: ' + d.v + '×'); return; }
    // jm-v169: Shuffle and Repeat are simple toggles — tap once to turn
    // on, tap again to turn off. The old code called renderNowPlaying()
    // (no full rebuild), so the button's gold "on" look never changed
    // even though the state flipped; flip the class on the button
    // itself, like the thumbs do. Repeat used to cycle off→all→one→off,
    // so a second tap went to repeat-one instead of off; now it is
    // off↔all only. (handleAction gets the dataset, not the element,
    // so find the button by its data-action.)
    if (action === 'toggle-shuffle') { var _turningOn = !App.player.shuffle; App.player.setShuffle(_turningOn); if (_turningOn && App.player.reshuffleRemaining) App.player.reshuffleRemaining(); var _sb = document.querySelector('[data-action="toggle-shuffle"]'); if (_sb) _sb.classList.toggle('on', App.player.shuffle); return; }
    if (action === 'toggle-repeat') {
      // jm-v215 fix: this used to wipe the drawn repeat icon and put the
      // thin text '↻' back in (so the button shrank to a small faint
      // arrow when tapped). Keep the drawn icon, and cycle off → all →
      // one → off so repeat-one (and its little 1 badge) is reachable.
      var next = App.player.repeat === 'off' ? 'all' : (App.player.repeat === 'all' ? 'one' : 'off');
      App.player.setRepeat(next); var _rb = document.querySelector('[data-action="toggle-repeat"]'); if (_rb) { _rb.classList.toggle('on', next !== 'off'); _rb.innerHTML = repeatSvg(24) + (next === 'one' ? '<span class="rep1">1</span>' : ''); } return;
    }
    if (action === 'toggle-mode') {
      if (App.store.get('blockVideos')) { toast('Videos are blocked'); return; }
      // jm-v205: don't switch into video mode for a song with no real video.
      // Switching back to audio is always allowed (a video queue can land
      // on a song with no video — the Audio button must still get you out).
      if (App.player.mode === 'audio' && !hasRealVideo(App.player.current)) { toast('No video for this song'); return; }
      App.player.setMode(App.player.mode === 'audio' ? 'video' : 'audio'); App.renderNowPlaying(); return;
    }
    if (action === 'toggle-play') {
      if (castTogglePlay()) { App.renderNowPlaying(); return; }
      App.player.toggle(); App.renderNowPlaying(); return;
    }
    // Stream D: thumbs up / down on Now Playing. Tap again to clear.
    // Like boosts the artist/genre in future mixes, dislike hides the
    // song from every mix (store.songRatings). Buttons flip in place —
    // no full re-render, which would rebuild the player box.
    if (action === 'rate-up' || action === 'rate-down') {
      var cur = App.player.current; if (!cur) return;
      var want = action === 'rate-up' ? 'up' : 'down';
      var now = App.store.rateSong(cur.videoId, App.store.getRating(cur.videoId) === want ? '' : want);
      var root = document.getElementById('np-root');
      if (root) {
        var upB = root.querySelector('[data-action="rate-up"]'), dnB = root.querySelector('[data-action="rate-down"]');
        if (upB) upB.classList.toggle('on', now === 'up');
        if (dnB) dnB.classList.toggle('on', now === 'down');
      }
      toast(now === 'up' ? 'Liked — more like this in your mixes' : now === 'down' ? 'Disliked — hidden from your mixes' : 'Rating removed');
      App.syncSoon();
      return;
    }
    if (action === 'next') { App.player.next(); return; }
    if (action === 'prev') { App.player.prev(); return; }
    if (action === 'stop-mini') { App.player.stop(); App.updateMiniPlayer(); return; }
    if (action === 'open-lyrics') { App.go('lyrics'); return; }
    // Stream E: open a song's lyrics straight from a lyrics-search row
    // (the 🎤 on the row). Plays the song first when it is not the one
    // already playing, so the lyrics screen always has a current song.
    if (action === 'open-lyrics-for') {
      var sL = App.catalog.songById(d.song);
      if (!sL) return;
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player.current || App.player.current.videoId !== sL.videoId) {
        App.player.playSong(sL, [sL]);
      }
      App.go('lyrics'); return;
    }
    // Stream E: translate the current song's lyrics to English.
    // Toggles back to the original. A failed translation shows a plain
    // message — never invented words.
    if (action === 'translate-lyrics') {
      var lyr = App._lyrics;
      var lbody = document.getElementById('lyrics-body');
      if (!lyr || !lbody) { toast('Lyrics are still loading…'); return; }
      var tbtn = document.getElementById('lyr-translate-btn');
      if (App._lyricsTranslated) {
        App._lyricsTranslated = false;
        if (App._lyricsOrigHTML) lbody.innerHTML = App._lyricsOrigHTML;
        if (tbtn) tbtn.textContent = '🌐 Translate to English';
        return;
      }
      var srcText = lyr.kind === 'plain' ? (lyr.text || '') : (lyr.lines || []).map(function (l) { return l.text; }).join('\n');
      if (!srcText.trim()) { toast('No lyrics to translate'); return; }
      if (tbtn) tbtn.textContent = 'Translating…';
      window.JMLyrics.translate(srcText, 'en').then(function (trans) {
        var origLines = srcText.split('\n');
        var tLines = (trans || '').split('\n');
        var html;
        if (tLines.length === origLines.length) {
          html = '<div class="lyr-note">Translation — tap “Show original” to see the original only.</div>' +
            origLines.map(function (ln, i) {
              return '<div class="lyr-plain-line" ' + lyrDirAttr(ln) + '>' + esc(ln) + '</div>' +
                '<div class="lyr-trans" dir="ltr">' + esc(tLines[i] || '') + '</div>';
            }).join('');
        } else {
          // Line counts did not line up — show the translation as one
          // block under the original instead of mis-pairing lines.
          html = '<div class="lyr-note">Translation — shown below the original.</div>' +
            (App._lyricsOrigHTML || '') +
            '<div style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">' +
            tLines.map(function (ln) { return '<div class="lyr-trans" dir="ltr">' + esc(ln) + '</div>'; }).join('') + '</div>';
        }
        lbody.innerHTML = html;
        App._lyricsTranslated = true;
        if (tbtn) tbtn.textContent = 'Show original';
      }).catch(function () {
        toast('Translation is not available right now — check your connection and try again.');
        if (tbtn) tbtn.textContent = '🌐 Translate to English';
      });
      return;
    }
    if (action === 'recognize-song') { recognizeSong(); return; }
    if (action === 'recognize-dismiss') { clearRecognizeResult(); return; }
    if (action === 'save-audd-token') {
      var tokEl = document.getElementById('audd-token');
      var tokVal = tokEl ? tokEl.value.trim() : '';
      App.store.set('auddToken', tokVal);
      toast(tokVal ? 'Song recognition token saved' : 'Song recognition token cleared');
      return;
    }
    if (action === 'recognize-search') {
      clearRecognizeResult();
      var rq2 = (d.q || '').trim();
      var rinp = document.getElementById('search-input');
      if (rinp) rinp.value = rq2;
      App.searchQ = rq2;
      var rres = document.getElementById('search-results');
      if (rres) rres.innerHTML = searchResultsHTML(rq2);
      return;
    }
    if (action === 'cast') { startCast(); return; }
    if (action === 'pip') { try { if (window.JM && window.JM.enterPip) window.JM.enterPip(); } catch (e) {} return; }
    if (action === 'cast-stop') {
      hideSheet();
      try {
        var ctx2 = window.cast.framework.CastContext.getInstance();
        ctx2.endCurrentSession(true);
      } catch (e) {}
      return;
    }
    // Stream E: voice search — say a song or singer, it fills the search
    // box and runs the search. Mic button is only rendered when the
    // browser supports SpeechRecognition, so this never runs unsupported.
    if (action === 'mic-dismiss') {
      var mb = document.getElementById('mic-blocked'); if (mb) mb.remove(); return;
    }
    if (action === 'mic-open-settings') {
      var mb2 = document.getElementById('mic-blocked'); if (mb2) mb2.remove();
      if (window.JM && window.JM.openAppSettings) window.JM.openAppSettings();
      else toast('Allow the microphone in your browser settings');
      return;
    }
    if (action === 'voice-search') {
      if (!window.JMVoice || !window.JMVoice.isSupported()) { toast('Voice search is not supported in this browser'); return; }
      ensureMic(function (granted) {
        if (!granted) { showMicBlocked('voice search'); return; }
        startVoiceSearch();
      });
      return;
    }
    function startVoiceSearch() {
      var micBtn = document.querySelector('[data-action="voice-search"]');
      if (micBtn) micBtn.classList.add('listening');
      toast('Listening… say a song or singer');
      window.JMVoice.listen({
        onresult: function (text) {
          clearRecognizeResult();
          var inp = document.getElementById('search-input');
          if (inp) inp.value = text;
          App.searchQ = text;
          var res = document.getElementById('search-results');
          if (res) res.innerHTML = searchResultsHTML(text);
        },
        onerror: function (err) {
          if (err === 'not-allowed' || err === 'service-not-allowed') showMicBlocked('voice search');
          else if (err === 'no-speech') toast('Did not hear anything — try again');
          else if (err === 'network') toast('Voice search needs an internet connection');
          else toast('Voice search did not work — type instead');
        },
        onend: function () { if (micBtn) micBtn.classList.remove('listening'); }
      });
      return;
    }
    // Stream E: full voice control — "play", "pause", "next",
    // "previous", "play <song or singer>".
    if (action === 'voice-command') {
      if (!window.JMVoice || !window.JMVoice.isSupported()) { toast('Voice control is not supported in this browser'); return; }
      ensureMic(function (granted) {
        if (!granted) { showMicBlocked('voice control'); return; }
        startVoiceCommand();
      });
      return;
    }
    function startVoiceCommand() {
      hideSheet(); // the More sheet sits over the screen — close it first
      toast('Listening… say "play", "pause", "next" or "play <song>"');
      window.JMVoice.listen({
        onresult: function (text) {
          var cmd = window.JMVoice.parseCommand(text);
          if (!cmd) { toast('Did not catch that — try "play", "pause", "next" or "play <song>"'); return; }
          if (cmd.cmd === 'pause') { App.player.pause(); App.renderNowPlaying(); toast('Paused'); return; }
          if (cmd.cmd === 'play') {
            if (!App.player.current) { toast('Nothing playing yet — pick a song first'); return; }
            App.player.resume(); App.renderNowPlaying(); return;
          }
          if (cmd.cmd === 'next') { App.player.next(); return; }
          if (cmd.cmd === 'prev') { App.player.prev(); return; }
          if (cmd.cmd === 'play-query') {
            var hits = App.catalog.search(cmd.query, App.store.get('voiceFilter'), App.store.get('hiddenSongs'), App.store.get('hiddenArtists'), 100);
            if (!hits.length) { toast('No match for "' + cmd.query + '"'); return; }
            if (!requireLoginOk()) { App.go('signin'); return; }
            App._lastList = hits;
            App.player.playSong(hits[0], hits);
            App.go('nowplaying');
            return;
          }
        },
        onerror: function (err) {
          if (err === 'not-allowed' || err === 'service-not-allowed') showMicBlocked('voice control');
          else if (err === 'no-speech') toast('Did not hear anything — try again');
          else if (err === 'network') toast('Voice control needs an internet connection');
          else toast('Voice control did not work');
        }
      });
      return;
    }
    if (action === 'open-queue') { App.go('queue'); return; }
    if (action === 'home-tab') { App.homeTab = d.tab; App.render(); return; }
    if (action === 'play-mix') {
      var mix = App._mixes.filter(function (m) { return m.id === d.mix; })[0];
      if (mix) {
        var songs = mix.songs.map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
        if (!requireLoginOk()) { App.go('signin'); return; }
        App.player.playMix(songs);
        App.go('nowplaying');
      } else {
        // Curated playlists (from the admin) are not in _mixes — play them here.
        var cur = (App.store.get('curated') || []).filter(function (p) { return p.id === d.mix; })[0];
        if (cur) {
          var csongs = (cur.songs || []).map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
          if (!csongs.length) { toast('No songs in this playlist yet'); return; }
          if (!requireLoginOk()) { App.go('signin'); return; }
          App.player.playMix(csongs);
          App.go('nowplaying');
        }
      }
      return;
    }
    if (action === 'clear-cache') {
      // v1.16: report the real freed space (native returns bytes).
      var freed = App.player._call('clearCache');
      if (typeof freed === 'number' && freed > 0) toast('Cache cleared — freed ' + (freed / 1048576).toFixed(1) + ' MB');
      else toast('Cache cleared');
      App.render(); return;
    }
    if (action === 'check-new-songs') {
      // v1.16: the old code called searchNewSongs('','') and dropped the
      // results. Now it pulls for the user's top artists and shows what
      // it found (see App.checkNewSongs / App.onNewSongsResult).
      App.checkNewSongs();
      return;
    }
    if (action === 'theme-pick') { App.setTheme(d.theme); toast('Theme: ' + (d.theme === 'oled' ? 'Pure Black' : d.theme === 'midnight' ? 'Midnight' : 'Dark Gold')); return; }
    if (action === 'auth-tab') { App._authMode = d.mode === 'signup' ? 'signup' : 'signin'; App.render(); return; }
    if (action === 'auth-cancel') { App.go('home'); return; }
    if (action === 'changepw-show') { App._showChangePw = true; App.render(); return; }
    if (action === 'sync-now') {
      // v1.24: pull (union-merge) then push — the same merge as sign-in.
      if (!App.store.get('user')) { toast('Sign in to sync'); return; }
      toast('Syncing…');
      var syncFailed = false;
      App.api.syncGet().then(function (sd) {
        if (!sd || sd.error) { syncFailed = true; toast('Sync failed — check your connection'); return; }
        App.mergeSyncData(sd);
        App._bootSyncDone = true;
        return App.api.syncPush();
      }).then(function (r) {
        if (syncFailed) return;
        if (r && r.error) { toast('Sync failed — check your connection'); App._syncDirty = true; return; }
        App._syncDirty = false;
        toast('Synced'); App.render();
      });
      return;
    }
    if (action === 'switch-account') {
      if (!window.confirm('Are you sure you want to switch accounts? This signs you out.')) return;
      // v1.36 (#27): wait for the server sign-out (device row cleanup)
      // before clearing local state — the old code toasted "Signed out"
      // before the server answered, so a failed cleanup looked like a
      // success.
      App.api.signout().then(function () {
        App.store.set('user', null);
        saveNativeSession(null);
        App.restorePreLockSettings();
        App.store.set('adminLocks', { videos: false, womenVoices: false, downloads: false });
        App.go('signin');
      });
      return;
    }
    if (action === 'check-updates') {
      // v1.24: native updater bridge first (checkForUpdate on the JM
      // bridge, if this build has it); otherwise refresh the catalog
      // from the server (overlay: new/hidden songs, banner, curated)
      // and toast the result — never a dead button. NOTE: a Java void
      // bridge method returns undefined even when it EXISTS and ran,
      // so detect the bridge by method existence, not by return value
      // (the old check called checkForUpdate twice in the APK).
      // jm-v227: if we ALREADY know an update is available, install it
      // now instead of checking again — the old flow only ever said
      // "a new version is available" and never installed anything.
      // jm-v242: do NOT installUpdate() directly here — the native
      // pending update is only set by a native checkForUpdate, and the
      // banner path (fetch) never ran one, so install said "No update
      // is ready". Always native-check first; the update event then
      // installs because _updateRequested is set below.
      // jm-v227: remember the user asked for the update, so when the
      // check comes back saying one is available, it installs instead
      // of just toasting "a new version is available" again.
      App._updateRequested = true;
      var hasBridge = false;
      try { hasBridge = !!(App.player && App.player.backend && typeof App.player.backend.checkForUpdate === 'function'); } catch (e) {}
      if (!hasBridge) { try { hasBridge = !!(window.JM && typeof window.JM.checkForUpdate === 'function'); } catch (e) {} }
      if (hasBridge) {
        try { App.player._call('checkForUpdate'); } catch (e) { try { window.JM.checkForUpdate(); } catch (e2) {} }
        toast('Checking for updates…');
        // jm-v246: refresh the catalog files too, silently — the native
        // check only covers the APK version.
        try { App.catalog.refreshLive().catch(function () {}); } catch (e) {}
        return;
      }
      // jm-v246: web/iPhone — Check now must actually refetch the live
      // catalog files, not only the Supabase overlay. Before this it
      // toasted the same stale count forever (29,118 on his iPhone
      // while live was 32,523). Overlay applies after the swap so
      // admin-added songs are not wiped by the fresh ingest.
      toast('Refreshing catalog…');
      Promise.all([
        App.catalog.refreshLive().then(function (r) { return r; }, function () { return null; }),
        App.api.overlay().then(function (o) { return o; }, function () { return null; })
      ]).then(function (res) {
        var refreshed = res[0], o = res[1];
        if (!refreshed && (!o || o.error)) { toast('Could not refresh — check your connection'); return; }
        if (!o || o.error) o = {};
        if (o.banner != null) App.store.set('banner', o.banner);
        if (o.curated) App.store.set('curated', o.curated);
        if (o.hiddenSongs) Object.keys(o.hiddenSongs).forEach(function (k) { App.store.data.hiddenSongs[k] = true; });
        if (o.hiddenArtists) Object.keys(o.hiddenArtists).forEach(function (k) { App.store.data.hiddenArtists[k] = true; });
        if (o.editedLyrics) {
          // v1.24: admin lyrics overrides live in their own map so
          // resolveLyrics can check them FIRST (see lyrics.js step 0).
          App.catalog.adminLyrics = App.catalog.adminLyrics || {};
          Object.keys(o.editedLyrics).forEach(function (k) { App.catalog.lyrics[k] = o.editedLyrics[k]; App.catalog.adminLyrics[k] = o.editedLyrics[k]; });
        }
        if (o.addedSongs && o.addedSongs.length) App.catalog.addOverlaySongs(o.addedSongs);
        App.store.save();
        toast(refreshed
          ? 'Catalog refreshed — ' + App.catalog.songs.length.toLocaleString() + ' songs · ' + App.catalog.artists.length + ' singers'
          : 'Could not reach the song server — showing ' + App.catalog.songs.length.toLocaleString() + ' songs');
        App.render();
      });
      return;
    }
  }

  /* ---------- screens ---------- */
  var Screens = {};
  App.Screens = Screens;

  /* ---------- Home top (v1.24, Task C — Tab's WEB app look) ----------
     jm-v182: header rework (his call 2026-12-02): logo + "Jewish Music"
     on the left, a space, then on the right the bell, search and menu
     (menu at the very end). The name/sign-in pill is GONE from the
     header — the name shows inside (drawer account / Settings) and
     sign-in lives in the drawer. The bell opens the notifications
     inbox (receive-only — he does not send from it). */
  function homeTopHTML() {
    // jm-v204: the logo path is relative to the app root — the old
    // relative "icons/…" broke when the page is /admin/index.html
    // (it resolved to /admin/icons/…, which does not exist).
    var _logoBase = (location.pathname || '').indexOf('/admin/') !== -1 ? '../' : '';
    var h = '<div class="home-top">' +
      '<div class="home-head">' +
      // v1.24: OUR app icon — the black-and-gold JM headphones icon (his
      // pick from 2026-11-25), not Tab's gold music-note-in-circle logo.
      // jm-v199: width/height on the tag itself, so the 512px icon can
      // never blow up to full size if the CSS is stale or fails to load
      // (that is the giant logo in his screenshot).
      '<img class="home-logo" src="' + _logoBase + 'icons/icon-512.png" width="40" height="40" alt="Jewish Music">' +
      '<span class="home-title">Jewish Music</span>' +
      '<button class="home-icbtn" data-action="open-notifications" aria-label="Notifications"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg><span class="notif-dot" id="notif-dot" style="display:none"></span></button>' +
      '<button class="home-icbtn" data-nav="search" aria-label="Search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg></button>' +
      '<button class="home-icbtn" data-action="toggle-drawer" aria-label="Menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg></button>' +
      '</div>' +
      '<div class="home-mode">' +
      (App.store.get('privateSession') ? '<span class="pill" style="border:1px solid var(--accent);color:var(--accent);align-self:center;white-space:nowrap">🔒 Private</span>' : '') +
      '<button class="mode-pill' + (App.homeTab === 'music' ? ' on' : '') + '" data-action="home-tab" data-tab="music">♪ Music</button>' +
      (App.store.get('blockVideos') ? '' : '<button class="mode-pill' + (App.homeTab === 'video' ? ' on' : '') + '" data-action="home-tab" data-tab="video">▷ Videos</button>') +
      '</div>';
    return h + '</div>';
  }

  // v1.24: Smart Mixes as LARGE image cards (Tab's web app): the first
  // song's art as the full background, "FOR YOU" badge top-left, gold
  // round play button top-right, title + subtitle overlaid at the bottom.
  function mixCardLarge(m, c, tag) {
    var songs = (m.songs || []).map(function (id) { return c.songById(id); }).filter(Boolean);
    var cover = songs.length ? thumbCard(songs[0]) : '';
    // jm-v204: the song count in gold in front of the subtitle, e.g.
    // "20 songs · Because you listen to 8th Day". A subtitle that
    // already starts with its own count ("12 songs you loved") is left
    // as it is, never doubled.
    var _n = (m.songs || []).length;
    var _sub = m.sub || (_n + ' songs');
    var _subHTML = /^\d+\s+songs?\b/.test(_sub) ? esc(_sub) :
      '<span class="mix-count">' + _n + ' song' + (_n === 1 ? '' : 's') + '</span> · ' + esc(_sub);
    return '<div class="mixcard-lg" data-nav="list/mix/' + esc(m.id) + '" style="cursor:pointer">' +
      (cover ? '<img loading="lazy" src="' + esc(cover) + '" alt="">' : '<span class="mixcard-lg-empty">♪</span>') +
      '<span class="mix-scrim"></span>' +
      '<span class="mix-tag">' + esc(tag || 'FOR YOU') + '</span>' +
      '<button class="mix-play" data-action="play-mix" data-mix="' + esc(m.id) + '" aria-label="Play">▶</button>' +
      '<span class="mix-txt"><span class="t">' + esc(m.title) + '</span><span class="s">' + _subHTML + '</span></span></div>';
  }

  // v1.24 (Task J): Update banner on Home. It shows ONLY when a newer
  // version is actually known (App._updateAvailable, set by
  // App.checkForUpdateBanner) AND the updater bridge exists — with no
  // bridge there is no banner at all, never an empty or dead one. Tapping
  // "Update now" runs the SAME bridge path as Settings "Check now"
  // (data-action="check-updates").
  // jm-v168: a centered pop-up in the middle of the page, not a bar on
  // top (his words 2026-11-30).
  function updateBannerHTML() {
    if (!App._updateAvailable || App._updateDismissed) return '';
    var hasBridge = (App.player && App.player.native) || (window.JM && typeof window.JM.checkForUpdate === 'function');
    if (!hasBridge) return '';
    return '<div class="update-modal"><div class="update-card"><span class="ub-ic">⬆</span>' +
       '<span class="ub-t">Update available' + (App._updateVersion ? ' — v' + esc(App._updateVersion) : '') + '</span><span class="ub-s">Tap Update now. It downloads here, then Android asks you to tap Install.</span>' +
      '<button class="btn-gold" data-action="check-updates">Update now</button>' +
      '<button class="ub-x" data-action="dismiss-update" aria-label="Dismiss">✕</button></div></div>';
  }
  function cmpVersions(a, b) {
    var pa = String(a || '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    var pb = String(b || '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  // The version shown in Settings (and used by the update check): the
  // real installed version from the APK bridge (JM.getVersion returns
  // the package versionName) when present, else the single
  // JM_CONFIG.VERSION constant on web. Never a hardcoded literal in a
  // template — the old hardcoded "1.24" in Settings went stale and the
  // banner kept offering 1.29 to a phone already on 1.29.
  App.appVersion = function () {
    var v = '';
    try { if (window.JM && typeof window.JM.getVersion === 'function') v = window.JM.getVersion(); } catch (e) {}
    if (!v) v = (window.JM_CONFIG && window.JM_CONFIG.VERSION) || '';
    return String(v || '');
  };
  // Settings label: "Jewish Music 1.35 (build 35)". The bridge gives
  // only the versionName, so the build number comes from it — valid
  // because the project rule is name number == code (1.35/code 35).
  // A versionName that does not match that shape shows without a build.
  App.appVersionLabel = function () {
    var v = App.appVersion();
    var m = /^(\d+)\.(\d+)$/.exec(v);
    return 'Jewish Music ' + v + (m ? ' (build ' + m[2] + ')' : '');
  };
  App.checkForUpdateBanner = function () {
    if (App._updateChecked) return;
    App._updateChecked = true;
    var hasBridge = (App.player && App.player.native) || (window.JM && typeof window.JM.checkForUpdate === 'function');
    if (!hasBridge) return; // no bridge, no banner — ever
    var cur = App.appVersion();
    function newer(v) {
      if (!v || cmpVersions(v, cur) <= 0) return;
      App._updateAvailable = true; App._updateVersion = String(v);
      if (App.route === 'home') App.render();
    }
    // A native query, if this build's bridge offers one.
    try {
      var lv = App.player._call('getLatestVersion');
      if (lv) newer(lv);
    } catch (e) {}
    // version.json on the live site (GitHub Pages) — the same file the
    // in-app updater reads. Missing/unreachable = no banner, silently.
    // jm-v242: FIXED URL — location.origin dropped the /jewish-music
    // path, so this fetched https://jewish-music.github.io/version.json
    // (404) and the update banner NEVER showed. Always the full path,
    // cache-busted so a stale copy can't hide a new version.
    fetch('https://jewish-music.github.io/jewish-music/version.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('no version.json');
      return r.json();
    }).then(function (d) {
      // version.json carries versionName/versionCode (not "version").
      if (d && (d.versionName || d.version)) newer(d.versionName || d.version);
    }).catch(function () {});
  };
  // jm-v227: download the update found by the last check and install it
  // (native Updater.downloadAndInstall). Returns true when the install
  // was started. The old flow never called this — tapping Update only
  // re-checked and toasted "a new version is available" again.
  App.installUpdate = function () {
    var started = false;
    try {
      if (App.player && App.player.backend && typeof App.player.backend.downloadAndInstallUpdate === 'function') {
        App.player._call('downloadAndInstallUpdate'); started = true;
      }
    } catch (e) {}
    if (!started) {
      try {
        if (window.JM && typeof window.JM.downloadAndInstallUpdate === 'function') {
          window.JM.downloadAndInstallUpdate(); started = true;
        }
      } catch (e) {}
    }
    if (started) toast('Downloading update…');
    return started;
  };

  function playAllBtn(label) {
    return '<button class="btn block" data-action="play-all" style="margin:0 0 12px">' + esc(label || '▶ Play All') + '</button>';
  }

  function homeMusicHTML() {
    var c = App.catalog, st = App.store;
    var vf = st.get('voiceFilter');
    var banner = st.get('banner');
    var mixes = st.smartMixes(c);
    App._mixes = mixes;
    var quick = c.latestReleases(20, vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
    App._lastList = quick;
    var latest = c.latestReleases(12, vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
    var artists = c.visibleArtists(vf, App.store.get('hiddenArtists')).slice(0, 20);
    var curated = st.get('curated') || [];
    // Recently Played shows each song ONCE — playing the same song again
    // moves it to the top instead of showing it five times in a row.
    var _seenHist = {};
    var hist = (st.get('history') || []).filter(function (hh) { if (_seenHist[hh.videoId]) return false; _seenHist[hh.videoId] = 1; return true; }).slice(0, 8).map(function (hh) { return c.songById(hh.videoId); }).filter(Boolean);
    var h = '';
    if (banner) h += '<div class="banner"><b>Announcement</b>' + esc(banner) + '</div>';
    h += updateBannerHTML();
    // jm-v191: the header AND the genre tab row stay at the top while
    // the rest scrolls (his 2026-12-02 video: the tab row was
    // half-clipped under the header). One sticky block with a solid
    // background, so content scrolling under it disappears cleanly
    // instead of showing half-cut. The Genres heading is dropped —
    // the chips are the tabs, each one opens its genre. Order is
    // GENRE_ORDER; 'Hasidic' is shown as 'Chasidish'.
    // jm-v206: the genre → arrow moves ON TOP — a slim header line above
    // the chips (label left, arrow right), like the other sections'
    // headers. The arrow opens the Genres page (all tiles + counts).
    // The chips themselves are unchanged (no counts).
    var genreChips = GENRE_ORDER.slice();
    h += '<div class="home-sticky">' + homeTopHTML() +
      '<div class="home-genre-head"><span class="home-genre-title">Genres</span>' +
      '<button class="arrow genre-arrow" data-nav="list/genres" aria-label="All genres">' + arrowSvg('right') + '</button></div>' +
      '<div class="home-genre-row"><div class="catchips home-catchips">' +
      genreChips.map(function (g) {
        return '<button class="catchip" data-nav="list/genre/' + encodeURIComponent(g) + '">' + esc(g) + '</button>';
      }).join('') + '</div></div></div>';
    // jm-v201: the greeting and Smart Mixes are ONE section now (his call:
    // two sections made Home slower to load — one section, one render).
    // The heading carries the time-of-day greeting, and the mixes that
    // fit the time of day come first: upbeat in the morning, calm in the
    // evening, quiet at night. Off when the timeOfDayHome setting is off.
    var hr = new Date().getHours();
    var tod = hr >= 5 && hr < 12 ? { label: 'Good morning', first: ['mood-workout', 'mood-party', 'mood-commute'] }
      : hr >= 12 && hr < 17 ? { label: 'Good afternoon', first: ['mood-commute', 'mood-party', 'mood-workout'] }
      : hr >= 17 && hr < 21 ? { label: 'Good evening', first: ['mood-relax', 'mood-focus'] }
      : { label: 'Late night', first: ['mood-sleep', 'mood-relax'] };
    var mixesTitle = 'Smart Mixes For You', mixesOrdered = mixes;
    if (st.get('timeOfDayHome') !== false) {
      mixesTitle = tod.label + ' — Smart Mixes For You';
      var firstIds = {};
      tod.first.forEach(function (id) { firstIds[id] = 1; });
      var head = [], rest = [];
      mixes.forEach(function (m) { (firstIds[m.id] ? head : rest).push(m); });
      head.sort(function (a, b) { return tod.first.indexOf(a.id) - tod.first.indexOf(b.id); });
      mixesOrdered = head.concat(rest);
    }
    // jm-v232: never a section header over an empty body, and never
    // a 0-songs placeholder mix while the catalog is still loading.
    // jm-v239: DJ & Remixes first in the sideways row (his request).
    mixesOrdered = mixesOrdered.slice().sort(function (a, b) {
      return (a.id === 'mood-dj' ? 0 : 1) - (b.id === 'mood-dj' ? 0 : 1);
    });
    var mixesShown = mixesOrdered.filter(function (m) { return (m.songs || []).length; });
    if (mixesShown.length) {
      h += '<div class="sec">' + secHead(mixesTitle) +
        rowX(mixesShown.map(function (m) { return mixCardLarge(m, c, 'FOR YOU'); }).join('')) + '</div>';
    }
    if (curated.length) {
      h += '<div class="sec">' + secHead('Curated Playlists', 'list/curated') +
        rowX(curated.map(function (p) {
          return mixCardLarge({ id: p.id, title: p.name, sub: (p.songs || []).length + ' songs • by the Admin', songs: p.songs || [] }, c, 'FEATURED');
        }).join('')) + '</div>';
    }
    // v1.24 (Task N): Recently Played on Home (it used to live only in Library).
    if (hist.length) {
      h += '<div class="sec">' + secHead('Recently Played', 'library') +
        rowX(hist.map(function (s) { return vCard(s); }).join('')) + '</div>';
    }
    // Singers sits between Recently Played and Quick Picks (his call).
    if (artists.length) h += '<div class="sec">' + secHead('Singers', 'list/singers') + rowX(artists.map(artistCard).join('')) + '</div>';
    // v1.24: Quick Picks scrolls SIDEWAYS in 4-row columns (Tab's web app:
    // "4-row sideways horizontal grid"), with the → arrow in the header.
    if (quick.length) h += '<div class="sec">' + secHead('Quick Picks', 'list/quickpicks') +
      '<div class="qp-grid">' + quick.map(function (s) { return songRow(s, quick, { showFav: true }); }).join('') + '</div></div>';
    if (latest.length) h += '<div class="sec">' + secHead('Latest Releases', 'list/latest') +
      rowX(latest.map(function (s) {
        return '<div class="vcard"><button style="display:block;width:100%;text-align:left" data-play="' + esc(s.videoId) + '">' +
          '<span class="thumb"><img loading="lazy" src="' + esc(thumbCard(s)) + '" alt=""><span class="play"><span>▶</span></span></span>' +
          '<span class="t" style="display:block">' + esc(s.title) + '</span>' +
          '<span class="s" style="display:block">' + esc(s.artist) + ' • ' + (s.year || '') + '</span></button></div>';
      }).join('')) + '</div>';
    var _albums = c.visibleAlbums().slice(0, 12);
    if (_albums.length) h += '<div class="sec">' + secHead('Albums', 'list/albums') +
      rowX(_albums.map(function (al) {
        return '<div class="vcard"><button style="display:block;width:100%;text-align:left" data-album="' + esc(al.artistId + '/' + al.name) + '">' +
          '<span class="thumb"><img loading="lazy" src="' + esc(al.cover) + '" alt=""></span>' +
          '<span class="t" style="display:block">' + esc(al.name) + '</span>' +
          '<span class="s" style="display:block">' + esc(al.artist) + ' • ' + al.count + ' songs</span></button></div>';
      }).join('')) + '</div>';
    return h;
  }

  function homeVideoHTML() {
    var c = App.catalog, vf = App.store.get('voiceFilter');
    var st = App.store;
    // jm-v172: Videos from ALL years (not just 2024+), newest first.
    // jm-v194: sorted-videos list is cached in the catalog (was a 29k
    // filter+sort on every Home render).
    var vids = c.visibleVideosSorted(vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists')).slice(0, 30);
    App._lastList = vids;
    // Top Video Artists: the artists with the most videos in the catalog.
    var byArtist = {};
    vids.forEach(function (s) { byArtist[s.artistId] = (byArtist[s.artistId] || 0) + 1; });
    var artists = c.visibleArtists(vf, App.store.get('hiddenArtists'))
      .filter(function (a) { return byArtist[a.id]; })
      .sort(function (a, b) { return (byArtist[b.id] || 0) - (byArtist[a.id] || 0); })
      .slice(0, 20);
    // v1.24: same Home top as Music (logo, Sign In pill, gold pills) — the
    // category chips live on the Music tab only (the recording shows the
    // Videos content starting directly with "Featured Videos").
    var h = updateBannerHTML() + homeTopHTML();
    // v1.24 (Task C, Videos tab — from his screen recording): Featured
    // Videos, Latest Video Releases, Top Video Artists. Each section has
    // the → arrow in its header; tapping a video plays it in video mode.
    if (vids.length) {
      h += '<div class="sec">' + secHead('Featured Videos', 'list/featured') +
        rowX(vids.slice(0, 12).map(videoCard).join('')) + '</div>';
      h += '<div class="sec">' + secHead('Latest Video Releases', 'list/videos') + rowX(vids.slice(12, 24).map(videoCard).join('')) + '</div>';
    }
    if (artists.length) {
      h += '<div class="sec">' + secHead('Top Video Artists', 'list/singers') + rowX(artists.map(artistCard).join('')) + '</div>';
    }
    return h;
  }

  Screens.home = function () {
    if (App.store.get('blockVideos')) App.homeTab = 'music';
    return App.homeTab === 'video' ? homeVideoHTML() : homeMusicHTML();
  };

  /* ---------- lists / singer / album / search ---------- */
  Screens.list = function (arg) {
    var kind = arg[0] || '', c = App.catalog, vf = App.store.get('voiceFilter');
    var title = kind, html = '';
    function setList(list) { App._lastList = list; }
    if (kind === 'mixes') {
      title = 'Smart Mixes For You';
      var mixes = App.store.smartMixes(c); App._mixes = mixes;
      html = mixes.map(function (m) {
        return '<button class="setrow" data-nav="list/mix/' + esc(m.id) + '"><span class="ic">' + esc(m.emoji) + '</span><span class="mid"><span class="t">' + esc(m.title) + '</span><span class="s">' + esc(m.sub) + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('');
    } else if (kind === 'mix') {
      // One mix's song list: tapping a mix card/row opens this; the play
      // button on the card (or the Play mix button here) plays it.
      var mixId = arg[1] || '';
      var allMixes = App.store.smartMixes(c); App._mixes = allMixes;
      var mix = allMixes.filter(function (m) { return m.id === mixId; })[0];
      var msongs = [];
      if (mix) {
        title = mix.title;
        msongs = mix.songs.map(function (id) { return c.songById(id); }).filter(Boolean);
      } else {
        var cur2 = (App.store.get('curated') || []).filter(function (p) { return p.id === mixId; })[0];
        if (cur2) {
          title = cur2.name;
          msongs = (cur2.songs || []).map(function (id) { return c.songById(id); }).filter(Boolean);
        }
      }
      setList(msongs);
      if (!msongs.length) {
        html = '<div class="empty">No songs in this mix yet.</div>';
      } else {
        html = '<div style="display:flex;gap:10px;margin:0 0 12px">' +
          '<button class="btn" style="flex:1" data-action="play-all">▶ Play All</button>' +
          '<button class="btn ghost" style="flex:1" data-action="shuffle-mix" data-mix="' + esc(mixId) + '">🔀 Shuffle</button></div>' +
          listToolsHTML() +
          songListHTML(msongs, msongs, { showFav: true });
      }
    } else if (kind === 'quickpicks' || kind === 'latest') {
      title = kind === 'quickpicks' ? 'Quick Picks' : 'Latest Releases';
      // jm-v172: 'latest' spans ALL years. Quick Picks stays a short newest mix.
      // jm-v192: the 'Latest Releases' list is 300 songs — filtering +
      // sorting the whole catalog and building 300 rows made opening
      // the screen slow. Show the first 100 right away and load the
      // rest with "Show more" (no extra tap to see them all, just
      // faster to open). Play All still queues the full 300.
      var list;
      if (kind === 'latest') {
        var allSongs = c.visibleSongs(vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
        allSongs.sort(function (a, b) { return (b.year || 0) - (a.year || 0) || (a.artist + a.title).localeCompare(b.artist + b.title); });
        // v1.36 (#62): Play All / Select all act on App._lastList — the
        // old code stored the whole catalog here while only showing
        // 300, so Play All queued ~29k songs. Store the displayed
        // slice, like every other list does.
        list = applyListSort(allSongs).slice(0, 300);
        setList(list);
        App._latestShown = 100;
      } else {
        list = c.latestReleases(60, vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists')); setList(list);
      }
      html = list.length ? playAllBtn('▶ Play All') + listToolsHTML() + (kind === 'latest' ? '<div id="latest-list">' + latestListHTML() + '</div>' : songListHTML(list, list, { showFav: true })) : '<div class="empty">No songs here yet.</div>';
    } else if (kind === 'singers') {
      // jm-v198: the three small buttons sit BESIDE the "Singers" title
      // (his screenshot — the arrow pointed up at the title row), not
      // below the search bar. The generic h2 is skipped for singers
      // (title = '') and the title row is built here.
      title = '';
      // v1.18: search box + grid/list toggle. Results live in their own
      // div so typing / switching layout doesn't re-render the whole page.
      var lay = App.singersLayout || 'grid';
      // v1.22: type="text" (not "search") — same double-x fix as the main search.
      html = '<div style="display:flex;align-items:center;justify-content:space-between;margin:6px 0 14px"><h2 style="font-size:22px;margin:0">Singers</h2>' +
        '<div style="display:flex;gap:8px">' +
        '<button class="btn-outline" data-action="singers-sort" style="padding:6px 12px;font-size:12px">⇅ ' + (App._singersSort === 'za' ? 'Z–A' : 'A–Z') + '</button>' +
        '<button class="btn-outline" data-action="toggle-singer-select" style="padding:6px 12px;font-size:12px">' + (App._singerSelectMode ? '✕ Done' : '✓ Select') + '</button>' +
        '<button class="btn-outline" data-action="toggle-singers-layout" style="padding:6px 12px;font-size:12px">' + (lay === 'grid' ? '☰ List' : '⊞ Grid') + '</button>' +
        '</div></div>' +
        '<div class="searchbar">🔍<input id="singers-input" type="text" placeholder="Search singers…" autocomplete="off" value="' + esc(App.singersQ || '') + '">' +
        '<button class="clr" data-action="clear-singers-search">✕</button></div>' +
        // A–Z fast-scroll strip on the right edge (hidden while
        // searching — the filtered list is short already).
        '<div class="singers-wrap' + ((App.singersQ || '').trim() ? ' searching' : '') + '" id="singers-wrap">' +
        '<div id="singers-results">' + singersResultsHTML() + '</div>' +
        singersAZHTML() + '</div>';
    } else if (kind === 'albums') {
      title = 'Albums';
      html = '<div class="grid2">' + c.visibleAlbums().slice(0, 120).map(function (al) {
        return '<div class="vcard" style="width:100%"><button style="display:block;width:100%;text-align:left" data-album="' + esc(al.artistId + '/' + al.name) + '">' +
          '<span class="thumb"><img loading="lazy" src="' + esc(al.cover) + '" alt=""></span>' +
          '<span class="t" style="display:block">' + esc(al.name) + '</span>' +
          '<span class="s" style="display:block">' + esc(al.artist) + ' • ' + al.count + ' songs • ' + (al.year || '') + '</span></button></div>';
      }).join('') + '</div>';
    } else if (kind === 'videos' || kind === 'featured') {
      title = kind === 'featured' ? 'Featured Videos' : 'Latest Video Releases';
      // jm-v172: total real videos (all years) for the header; render the newest 60.
      // jm-v194: sorted-videos list is cached in the catalog (was a 29k
      // filter+sort on every Videos render).
      var vidsAll = c.visibleVideosSorted(vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
      // v1.36 (#62): store the displayed 60, not all 7,860 — Play All /
      // Select all act on _lastList.
      var vids = vidsAll.slice(0, 60); setList(vids);
      // Tab's list page: detail-hero header (square thumb + title + Play /
      // Shuffle) + rows, with a layout switch to the card grid. The layout
      // choice is global (listLayout in the store) so it applies everywhere.
      var vLayout = App.store.get('listLayout') || 'list';
      var vHero = vids.length ? thumb(vids[0]) : '';
      html = '<div class="detail-hero">' +
        '<img src="' + esc(vHero) + '" alt="">' +
        '<div style="flex:1;min-width:0">' +
        '<h2>' + esc(title) + '</h2>' +
        '<p>Music videos • ' + vidsAll.length + ' songs</p>' +
        '<div class="hero-btns">' +
        '<button class="btn-gold" data-action="play-all">▶ Play</button>' +
        '<button class="btn-outline" data-action="shuffle-list">⇄ Shuffle</button>' +
        '<button class="btn-outline" data-action="toggle-layout">' + (vLayout === 'list' ? '⊞ Grid' : '☰ List') + '</button>' +
        '</div></div></div>';
      // Stream A: Sort + Select sit below the hero (the hero already has
      // its own layout button); the list is sorted by listSort.
      var vidsSorted = applyListSort(vids);
      html += '<div style="display:flex;justify-content:flex-end;gap:8px;margin:12px 0 10px">' + sortBtn() + selectBtn() + '</div>';
      if (vLayout === 'grid') {
        html += '<div class="grid2">' + vidsSorted.map(videoCard).join('') + '</div>';
      } else {
        html += '<div class="vlist">' + vidsSorted.map(function (s) { return songRow(s, vids, { showFav: true, video: true }); }).join('') + '</div>';
      }
    } else if (kind === 'genre') {
      var g = arg[1] || ''; title = ''; // v1.18: big header carries the name
      var gs = c.visibleSongs(vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists')).filter(function (s) { return ((c.byId[s.artistId] || {}).g || '') === g; });
      setList(gs);
      if (!gs.length) {
        html = '<div class="empty">No songs in this genre yet.</div>';
      } else {
        // v1.18: genre pages like the reference — big header (collage +
        // large name + pink Play button), then Artists, Singles, Songs.
        // The genre shows its ARTISTS first (tapping one opens the
        // artist, where their albums live) — not albums.
        var gThumbs = gs.slice(0, 4).map(function (s) { return thumb(s); });
        var gAlbums = c.visibleAlbums().filter(function (al) { return ((c.byId[al.artistId] || {}).g || '') === g; });
        var gArtists = c.visibleArtists(vf, App.store.get('hiddenArtists')).filter(function (a) { return (a.g || '') === g; });
        var gSingles = gs.filter(function (s) { return s.isSingle; });
        var gh = '<div class="genre-head"><span class="collage">' + gThumbs.map(function (t) { return '<span class="cell"><img loading="lazy" src="' + esc(t) + '" alt=""></span>'; }).join('') + '</span>' +
          '<div class="ginfo"><h2>' + esc(g) + '</h2><div class="gsub">' + gs.length.toLocaleString() + ' songs' + (gArtists.length ? ' • ' + gArtists.length + ' artists' : '') + '</div></div>' +
          '<button class="gplay" data-play="' + esc(gs[0].videoId) + '">▶ Play</button></div>';
        if (gArtists.length) {
          gh += '<div class="sec">' + secHead('Artists') +
            '<div class="singers-grid">' + gArtists.map(function (a) {
              return '<button class="sgcell" data-singer="' + esc(a.id) + '"><img loading="lazy" src="' + esc(a.thumb || '') + '" alt="" onerror="this.src=\'https://i.ytimg.com/vi/' + esc(a.av || '') + '/mqdefault.jpg\'"><span class="n">' + esc(a.n) + '</span><span class="s">' + (a.songs || []).length + ' songs</span></button>';
            }).join('') + '</div></div>';
        }
        if (gSingles.length) {
          gh += '<div class="sec">' + secHead('Singles') +
            rowX(gSingles.slice(0, 12).map(function (s) {
              return '<div class="vcard' + (App._selected[s.videoId] ? ' sel' : '') + '"><button style="display:block;width:100%;text-align:left" data-play="' + esc(s.videoId) + '">' +
                '<span class="thumb"><img loading="lazy" src="' + esc(thumb(s)) + '" alt=""><span class="play"><span>▶</span></span>' +
                (App._selectMode ? '<span class="selbox' + (App._selected[s.videoId] ? ' on' : '') + '">' + (App._selected[s.videoId] ? '✓' : '') + '</span>' : '') +
                (App.store.isDownloaded(s.videoId) ? '<span class="dlmark-card" title="Downloaded">⬇</span>' : '') + '</span>' +
                '<span class="t" style="display:block">' + esc(s.title) + '</span>' +
                '<span class="s" style="display:block">' + esc(s.artist) + ' • ' + fmtDur(s.duration) + '</span></button></div>';
            }).join('')) + '</div>';
        }
        // Songs use the global layout (listLayout): Tab's rows, or a card grid.
        gh += '<div class="sec"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><h2 style="font-size:21px;margin:0">Songs</h2>' +
          listToolsInlineHTML() + '</div>' + playAllBtn('▶ Play All') + songListHTML(gs, gs, { showFav: true }) + '</div>';
        html = gh;
      }
    } else if (kind === 'genres') {
      title = 'Genres';
      var counts = {};
      c.visibleSongs(vf, App.store.get('hiddenSongs'), App.store.get('hiddenArtists')).forEach(function (s) { var g = (c.byId[s.artistId] || {}).g || 'Other'; counts[g] = (counts[g] || 0) + 1; });
      // v1.18: tiles, not plain rows — the approved mockup (muted
      // professional gradients, genre name + song count).
      var genreColors = {
        'Acapella': ['#5b4a8a', '#3d2f66'], 'Bands': ['#8a6a3b', '#5f4526'],
        'Chazzanut': ['#4a6b8a', '#2f4a63'], 'Chill': ['#3f7a6e', '#2a554c'],
        'Israeli': ['#6b8a4a', '#465e2f'], 'Kids': ['#8a4a6b', '#5f2f47'],
        'Chasidish': ['#7a3f3f', '#542a2a'],
        'English': ['#b56a2a', '#7a451a'], 'Women': ['#b05a7a', '#7a3a52'],
        'Choirs': ['#6b5a8a', '#473a63']
      };
      html = '<div class="genre-tiles">' + Object.keys(counts).sort(function (a, b) { return GENRE_ORDER.indexOf(a) - GENRE_ORDER.indexOf(b); }).map(function (g) {
        var col = genreColors[g] || ['#4a3a34', '#2e2420'];
        return '<button class="gtile" data-nav="list/genre/' + encodeURIComponent(g) + '" style="background:linear-gradient(135deg,' + col[0] + ',' + col[1] + ')"><span class="n">' + esc(g) + '</span><span class="c">' + counts[g].toLocaleString() + ' songs</span></button>';
      }).join('') + '</div>';
    } else if (kind === 'genre-albums') {
      // v1.18: the full Albums grid for one genre (from the genre page's
      // Albums arrow). Albums whose artist's genre chip matches.
      var ga = arg[1] || ''; title = ga + ' — Albums';
      var gAlbums = c.visibleAlbums().filter(function (al) { return ((c.byId[al.artistId] || {}).g || '') === ga; });
      html = gAlbums.length ? '<div class="grid2">' + gAlbums.map(function (al) {
        return '<div class="vcard" style="width:100%"><button style="display:block;width:100%;text-align:left" data-album="' + esc(al.artistId + '/' + al.name) + '">' +
          '<span class="thumb"><img loading="lazy" src="' + esc(al.cover) + '" alt=""></span>' +
          '<span class="t" style="display:block">' + esc(al.name) + '</span>' +
          '<span class="s" style="display:block">' + esc(al.artist) + ' • ' + al.count + ' songs • ' + (al.year || '') + '</span></button></div>';
      }).join('') + '</div>' : '<div class="empty">No albums in this genre yet.</div>';
    } else if (kind === 'curated') {
      title = 'Curated Playlists';
      html = (App.store.get('curated') || []).map(function (p) {
        return '<button class="setrow" data-nav="list/mix/' + esc(p.id) + '"><span class="ic">🎵</span><span class="mid"><span class="t">' + esc(p.name) + '</span><span class="s">' + (p.songs || []).length + ' songs • by the Admin</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('') || '<div class="empty">No curated playlists yet.</div>';
    }
    // v1.18: the genre page has its own big header — skip the plain title.
    return (title ? '<h2 style="font-size:22px;margin:6px 0 14px">' + esc(title) + '</h2>' : '') + html;
  };

  Screens.singer = function (arg) {
    var a = App.catalog.byId[arg[0]];
    if (!a) return '<div class="empty">Singer not found.</div>';
    var albums = App.catalog.artistAlbums(a.id);
    var singles = App.catalog.artistSingles(a.id);
    var all = App.catalog.artistSongs(a.id);
    App._lastList = all;
    var h = '<div style="text-align:center;padding:10px 0 4px"><img src="' + esc(a.thumb || '') + '" onerror="this.src=\'https://i.ytimg.com/vi/' + esc(a.av || '') + '/mqdefault.jpg\'" style="width:120px;height:120px;border-radius:50%;object-fit:cover;margin:0 auto">' +
      '<h2 style="margin-top:12px;font-size:24px">' + esc(a.n) + '</h2>' +
      '<div style="color:var(--muted);margin-top:4px">' + esc(a.h || '') + ' • ' + esc(a.g || '') + ' • ' + all.length + ' songs</div></div>' +
      // v1.24 (Task N): Shuffle on the artist page — plays the artist's
      // songs in a random order. Play plays them in order (same list).
      // jm-v227: Play uses play-artist (this singer's songs, in order),
      // not the generic play-all (App._lastList, which any page can
      // overwrite, so it could play other singers' songs).
      '<div style="display:flex;gap:10px;margin:14px 0 4px">' +
      '<button class="btn" style="flex:1" data-action="play-artist" data-artist="' + esc(a.id) + '">▶ Play</button>' +
      '<button class="btn ghost" style="flex:1" data-action="shuffle-artist" data-artist="' + esc(a.id) + '">🔀 Shuffle</button></div>';
    if (albums.length) {
      h += '<div class="sec">' + secHead('Albums — newest first') + '<div class="grid2">' + albums.map(function (al) {
        return '<div class="vcard" style="width:100%"><button style="display:block;width:100%;text-align:left" data-album="' + esc(al.artistId + '/' + al.name) + '">' +
          '<span class="thumb"><img loading="lazy" src="' + esc(al.cover) + '" alt=""></span>' +
          '<span class="t" style="display:block">' + esc(al.name) + '</span>' +
          '<span class="s" style="display:block">' + (al.year || '') + ' • ' + al.count + ' songs</span></button></div>';
      }).join('') + '</div></div>';
    }
    if (singles.length) {
      h += '<div class="sec">' + secHead('Singles') + listToolsHTML() + songListHTML(singles, all, { showFav: true }) + '</div>';
    }
    if (!albums.length && !singles.length) h += '<div class="empty">No songs for this singer yet.</div>';
    return h;
  };

  Screens.album = function (arg) {
    // v1.36 (#61): the player is created after the catalog loads — a
    // deep link before that threw (App.player null) and the screen
    // never swapped. Show Loading… instead.
    if (!App.player) return '<div class="empty">Loading…</div>';
    var artistId = arg[0], name = arg[1] || '';
    var a = App.catalog.byId[artistId];
    var al = App.catalog.albums.filter(function (x) { return x.artistId === artistId && x.name === name; })[0];
    if (!al) return '<div class="empty">Album not found.</div>';
    // v1.16: guard — an album with no songs used to throw on al.songs[0].
    if (!al.songs.length) return '<div class="empty">No songs in this album yet.</div>';
    App._lastList = al.songs;
    var h = '<div style="display:flex;gap:16px;align-items:center;padding:8px 0 4px"><img src="' + esc(thumbSmallUrl(al.cover)) + '" style="width:110px;height:110px;border-radius:14px;object-fit:cover">' +
      '<div style="min-width:0"><h2 style="font-size:22px;line-height:1.25">' + esc(al.name) + '</h2>' +
      '<div style="color:var(--muted);margin-top:6px">' + esc(al.artist) + '</div>' +
      '<div style="color:var(--muted);margin-top:2px">' + (al.year || '') + ' • ' + al.count + ' songs</div></div></div>' +
      '<button class="btn block" data-action="play-all" style="margin:16px 0 8px">▶ Play album</button>' +
      (App.player.native ? '<button class="btn ghost block" data-action="download-all" style="margin-bottom:8px">⬇ Download all (' + al.songs.length + ' songs)</button>' : '') +
      listToolsHTML() +
      (function () {
        var aLay = App.store.get('listLayout') || 'list';
        var aSongs = applyListSort(al.songs);
        if (aLay === 'grid') return '<div class="grid2">' + aSongs.map(function (s) { return vCard(s); }).join('') + '</div>';
        return '<div class="vlist">' + aSongs.map(function (s, i) { return songRow(s, al.songs, { index: i + 1, showFav: true }); }).join('') + '</div>';
      })();
    return h;
  };

  // v1.18: the Singers page results. Grid = 3 columns of circular artist
  // images + names; list = alphabetical with letter headers, small image
  // + name + ⋮ menu. Filters by the search box as you type.
  // jm-v195: Singers page — the two big Grid/List boxes are replaced by
  // three small buttons (Sort / Select / List), and the page no longer
  // renders all 514 singers at once (that is what made opening it slow).
  // It shows the first 60 and loads 60 more per "Show more" tap.
  // A–Z fast scroll on the Singers page: letter of a singer, the strip
  // itself, and the jump. Jumping loads enough singers (in 60s) to
  // include the letter, then scrolls the first singer of that letter
  // to the top of the scroll area. Works in grid and list, A–Z and
  // Z–A; a letter with no singers jumps to the next letter that has
  // some, in the current sort direction.
  function singerLetter(a) {
    var L = (a.n || '?').trim().charAt(0).toUpperCase();
    return /[A-Z]/.test(L) ? L : '#';
  }
  function singersAZOrder() {
    var letters = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    return App._singersSort === 'za' ? letters.reverse() : letters;
  }
  function singersAZHTML() {
    if ((App.singersQ || '').trim()) return '';
    return '<div class="singers-az" id="singers-az" aria-label="Jump to letter">' +
      singersAZOrder().map(function (L) {
        return '<button type="button" data-az-letter="' + L + '" aria-label="Jump to ' + L + '">' + L + '</button>';
      }).join('') + '</div><div class="singers-az-bubble" id="singers-az-bubble" aria-hidden="true"></div>';
  }
  function jumpToSingerLetter(letter) {
    var artists = App.catalog.visibleArtists(App.store.get('voiceFilter'), App.store.get('hiddenArtists'));
    if (App._singersSort === 'za') artists = artists.slice().reverse();
    if (!artists.length) return;
    var order = singersAZOrder();
    var targetPos = order.indexOf(letter);
    var idx = -1;
    for (var i = 0; i < artists.length; i++) {
      if (order.indexOf(singerLetter(artists[i])) >= targetPos) { idx = i; break; }
    }
    if (idx === -1) idx = artists.length - 1;
    var need = Math.ceil((idx + 1) / 60) * 60;
    if ((App._singersShown || 60) < need) {
      App._singersShown = need;
      var sr = $('#singers-results');
      if (sr) sr.innerHTML = singersResultsHTML();
    }
    var foundLetter = singerLetter(artists[idx]);
    var el = document.querySelector('#singers-results [data-letter="' + foundLetter + '"]');
    var main = $('#screen');
    if (el && main) {
      var top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 8;
      main.scrollTop = Math.max(0, top);
    }
    document.querySelectorAll('#singers-az button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.azLetter === letter);
    });
    var bubble = $('#singers-az-bubble');
    if (bubble) {
      bubble.textContent = letter;
      bubble.classList.add('show');
      clearTimeout(App._azBubbleTimer);
      App._azBubbleTimer = setTimeout(function () { bubble.classList.remove('show'); }, 600);
    }
  }
  // Tap or drag along the strip. Pointer events + touch-action:none
  // (CSS) so scrubbing letters does not scroll the page instead.
  function bindSingersAZ() {
    var strip = $('#singers-az');
    if (!strip || strip.dataset.azbound) return;
    strip.dataset.azbound = '1';
    var scrubbing = false;
    function letterAt(e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-az-letter]') : null;
      if (t) return t.dataset.azLetter;
      var r = strip.getBoundingClientRect();
      var letters = singersAZOrder();
      var pos = Math.floor((e.clientY - r.top) / r.height * letters.length);
      return letters[Math.max(0, Math.min(letters.length - 1, pos))];
    }
    strip.addEventListener('pointerdown', function (e) {
      scrubbing = true;
      try { strip.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      jumpToSingerLetter(letterAt(e));
    });
    strip.addEventListener('pointermove', function (e) {
      if (!scrubbing) return;
      e.preventDefault();
      jumpToSingerLetter(letterAt(e));
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      strip.addEventListener(ev, function () { scrubbing = false; });
    });
  }
  // Show/hide the strip as the singers search box fills and clears.
  function refreshSingersAZ() {
    var wrap = $('#singers-wrap');
    if (!wrap) return;
    var searching = !!(App.singersQ || '').trim();
    wrap.classList.toggle('searching', searching);
    var strip = $('#singers-az'), bubble = $('#singers-az-bubble');
    if (searching) {
      if (strip) strip.style.display = 'none';
      if (bubble) bubble.style.display = 'none';
      return;
    }
    if (!strip) wrap.insertAdjacentHTML('beforeend', singersAZHTML());
    else strip.style.display = '';
    if (bubble) bubble.style.display = '';
    bindSingersAZ();
  }

  function singersResultsHTML() {
    var q = (App.singersQ || '').trim();
    var artists = App.catalog.visibleArtists(App.store.get('voiceFilter'), App.store.get('hiddenArtists'));
    // Folded Hebrew/English matching: "chaim" lists חיים singers,
    // "חיים" lists Chaim/Haim, misspellings still find the singer.
    if (q) artists = App.catalog.matchArtists(artists, q);
    else if (App._singersSort === 'za') artists = artists.slice().reverse();
    if (!artists.length) return '<div class="empty">No singers found' + (q ? ' for “' + esc(App.singersQ) + '”' : '') + '.</div>';
    var shown = Math.min(App._singersShown || 60, artists.length);
    var list = artists.slice(0, shown);
    var selMode = !!App._singerSelectMode;
    function sgCheck(id) {
      if (!selMode) return '';
      var on = !!App._selectedSingers[id];
      return '<span class="selbox' + (on ? ' on' : '') + '" style="position:absolute;top:6px;left:6px;z-index:2">' + (on ? '✓' : '') + '</span>';
    }
    // First singer of each letter carries the A–Z jump anchor.
    var seenLetter = {};
    function letterAttr(a) {
      if (q) return '';
      var L = singerLetter(a);
      if (seenLetter[L]) return '';
      seenLetter[L] = 1;
      return ' data-letter="' + L + '"';
    }
    var h = '';
    if (q) h += '<div style="color:var(--muted);margin:4px 2px 10px">' + artists.length + (artists.length === 1 ? ' singer' : ' singers') + ' match “' + esc(App.singersQ) + '”</div>';
    if ((App.singersLayout || 'grid') === 'grid') {
      h = '<div class="singers-grid">' + list.map(function (a) {
        return '<button class="sgcell' + (App._selectedSingers[a.id] ? ' sel' : '') + '" data-singer="' + esc(a.id) + '"' + letterAttr(a) + ' style="position:relative">' + sgCheck(a.id) + '<img loading="lazy" src="' + esc(a.thumb || '') + '" alt="" onerror="this.src=\'https://i.ytimg.com/vi/' + esc(a.av || '') + '/mqdefault.jpg\'"><span class="n">' + esc(a.n) + '</span><span class="s">' + (a.songs || []).length + ' songs</span></button>';
      }).join('') + '</div>';
    } else {
      var cur = '';
      list.forEach(function (a) {
        var L = singerLetter(a);
        if (!q && L !== cur) { cur = L; h += '<div class="letterhead">' + esc(L) + '</div>'; }
        h += '<button class="artistrow' + (App._selectedSingers[a.id] ? ' sel' : '') + '" data-singer="' + esc(a.id) + '"' + letterAttr(a) + '>' + sgCheck(a.id) + '<img loading="lazy" src="' + esc(a.thumb || '') + '" alt="" onerror="this.src=\'https://i.ytimg.com/vi/' + esc(a.av || '') + '/mqdefault.jpg\'"><span class="mid" style="flex:1;min-width:0"><span class="t" style="display:block">' + esc(a.n) + '</span><span class="s" style="display:block">' + esc(a.h || '') + ' • ' + (a.songs || []).length + ' songs</span></span><span class="menu" data-artist-menu="' + esc(a.id) + '">⋮</span></button>';
      });
    }
    if (shown < artists.length) {
      h += '<button class="btn block" data-action="show-more-singers" style="margin-top:12px">Show more (' + (artists.length - shown) + ' more)</button>';
    }
    if (selMode) {
      h += '<div id="singers-selbar" style="position:sticky;bottom:0;background:var(--card2);border-radius:14px;padding:10px 12px;margin-top:12px;display:flex;gap:8px;align-items:center;justify-content:space-between;z-index:5"><span id="singers-sel-count">' + Object.keys(App._selectedSingers).length + ' selected</span><span style="display:flex;gap:8px"><button class="btn-gold" data-action="play-selected-singers">▶ Play</button><button class="btn-outline" data-action="toggle-singer-select">✕ Done</button></span></div>';
    }
    return h;
  }

  // v1.18: the ⋮ menu on an artist row (list layout). Play plays the
  // artist's songs; View artist opens the artist's page.
  function openArtistMenu(artistId) {
    var a = App.catalog.byId[artistId];
    if (!a) return;
    showSheet('<h3 style="margin-bottom:6px">' + esc(a.n) + '</h3>' +
      '<div style="color:var(--muted);margin-bottom:12px">' + (a.songs || []).length + ' songs</div>' +
      '<button class="setrow" data-action="play-artist" data-artist="' + esc(artistId) + '"><span class="mid"><span class="t">▶ Play</span></span></button>' +
      '<button class="setrow" data-singer="' + esc(artistId) + '"><span class="mid"><span class="t">View artist</span></span></button>');
  }

  // Searchable settings index (for contextual search from Settings).
  // key = the control key (toggle/select/range) used to scroll to the row.
  var SETTINGS_INDEX = [
    { label: 'Auto-Queue Similar Songs', sub: 'Keep music playing automatically when a list ends', group: 'Playback & Audio', key: 'autoQueue' },
    { label: 'Data Saver Mode', sub: 'Saves cellular data', group: 'Playback & Audio', key: 'dataSaver' },
    { label: 'Playback Speed', sub: 'Current speed', group: 'Playback & Audio', key: 'playbackSpeed' },
    { label: 'Volume leveling', sub: 'Every song plays at the same loudness', group: 'Playback & Audio', key: 'volumeLeveling' },
    { label: 'Gapless playback', sub: 'No space between songs', group: 'Playback & Audio', key: 'gapless' },
    { label: 'Mono audio', sub: 'Merge left and right', group: 'Playback & Audio', key: 'monoAudio' },
    { label: 'Auto-pause on disconnect', sub: 'Pause when Bluetooth / headphones disconnect', group: 'Playback & Audio', key: 'autoPauseDisconnect' },
    { label: 'Crossfade', sub: 'Blend songs into each other', group: 'Playback & Audio', key: 'crossfade' },
    { label: 'Left / Right balance', sub: 'Shift volume left or right', group: 'Playback & Audio', key: 'balance' },
    { label: 'Audio & Equalizer', sub: 'Presets, custom sliders', group: 'Playback & Audio', nav: 'eq' },
    { label: 'Stream sources', sub: 'WEB_REMIX, TVHTML5, visionOS', group: 'Playback & Audio', nav: 'sources' },
    { label: 'Sefira / Acapella Only', sub: 'Show vocal & acapella tracks only', group: 'Kosher Filters & PIN Locks', key: 'acapellaOnly' },
    { label: 'No Acapella', sub: 'Hide vocal & acapella tracks', group: 'Kosher Filters & PIN Locks', key: 'noAcapella' },
    { label: "Women & Mixed Voices", sub: 'Women’s voices filter', group: 'Kosher Filters & PIN Locks', key: 'voiceFilterToggle' },
    { label: 'Block Videos', sub: 'Hide the Videos tab and play audio only', group: 'Kosher Filters & PIN Locks', key: 'blockVideos' },
    { label: 'Change Filter PIN', sub: 'PIN for changing filters', group: 'Kosher Filters & PIN Locks', key: 'pin-setup' },
    { label: 'Theme', sub: 'Dark Gold, Pure Black, Midnight', group: 'Appearance', key: 'theme' },
    { label: 'Wi-Fi Audio Quality', sub: 'Stream quality on Wi-Fi', group: 'Streaming, Data & Storage', key: 'audioQualityWifi' },
    { label: 'Mobile Data Audio Quality', sub: 'Stream quality on mobile data', group: 'Streaming, Data & Storage', key: 'audioQualityMobile' },
    { label: 'Default Video Quality', sub: 'Quality when a video plays', group: 'Streaming, Data & Storage', key: 'videoQuality' },
    { label: 'Offline-only mode', sub: 'Show just downloaded songs', group: 'Streaming, Data & Storage', key: 'offlineOnly' },
    { label: 'Wi-Fi-only downloads', sub: 'Downloads wait for Wi-Fi', group: 'Streaming, Data & Storage', key: 'wifiOnlyDownloads' },
    { label: 'Download quality', sub: 'Low, Normal or High for offline songs', group: 'Streaming, Data & Storage', key: 'downloadQuality' },
    { label: 'Song recognition token', sub: 'AudD token for Recognize a song', group: 'Song Recognition', key: '' },
    { label: 'Storage & Cache', sub: 'Downloads, storage, clear cache', group: 'Streaming, Data & Storage', key: 'clear-cache' },
    { label: 'Double-Tap Headset Button', sub: 'What a double-tap on the headset does', group: 'Headphones, Car & Screen', key: 'headsetDoubleTap' },
    { label: 'Triple-Tap Headset Button', sub: 'What a triple-tap on the headset does', group: 'Headphones, Car & Screen', key: 'headsetTripleTap' },
    { label: 'Android Auto', sub: 'Car', group: 'Headphones, Car & Screen', key: 'android-auto' },
    { label: 'Keep Screen Awake', sub: 'Prevent screen dimming during Lyrics or Driving', group: 'Headphones, Car & Screen', key: 'keepAwake' },
    { label: 'Check for updates & refresh catalog', sub: 'Check for a new app version', group: 'App & Updates', key: 'check-updates' },
    { label: 'Change password', sub: 'Set a new password', group: 'Account & Cloud Sync', key: 'changepw' },
    // Not a Settings row, but the user searches for it from Settings —
    // tapping it opens the sleep timer sheet (Now Playing control).
    { label: 'Sleep Timer', sub: 'Stop playing after 15, 30, 60 min or at the end of the song', group: 'Now Playing', key: 'sleep-menu', act: 'sleep-menu' }
  ];
  function settingsSearchHTML(q) {
    var needle = (q || '').trim().toLowerCase();
    if (!needle) return '<div class="empty"><div class="big">🔍</div>Search settings — try “sleep”, “women”, “theme”, “offline”…</div>';
    var hits = SETTINGS_INDEX.filter(function (e) {
      return (e.label + ' ' + e.sub + ' ' + e.group).toLowerCase().indexOf(needle) !== -1;
    });
    if (!hits.length) return '<div class="empty">No setting matches “' + esc(q) + '”.</div>';
    return '<div class="group"><h3>Settings</h3>' + hits.map(function (e) {
      return '<button class="setrow" data-action="goto-setting" data-key="' + esc(e.key || '') + '" data-label="' + esc(e.label) + '" data-nav2="' + esc(e.nav || '') + '" data-act="' + esc(e.act || '') + '"><span class="mid"><span class="t">' + esc(e.label) + '</span><span class="s">' + esc(e.group) + (e.sub ? ' • ' + esc(e.sub) : '') + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
    }).join('') + '</div>';
  }
  // Recent searches: saved only on Enter or a tapped result (jm-v243),
  // shown when the search box is empty. Prefix leftovers from the old
  // save-while-typing (Sh, Shm, Shmu next to Shmuli) are cleaned out:
  // an entry that is just the start of a longer entry is dropped.
  function cleanRecentSearches(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (q) {
      q = (q || '').trim();
      if (q.length < 2 || seen[q.toLowerCase()]) return;
      seen[q.toLowerCase()] = true; out.push(q);
    });
    return out.filter(function (q) {
      var low = q.toLowerCase();
      return !out.some(function (o) {
        return o !== q && o.toLowerCase().indexOf(low) === 0;
      });
    }).slice(0, 8);
  }
  function saveRecentSearch(q) {
    q = (q || '').trim();
    if (q.length < 2) return;
    var list = cleanRecentSearches(App.store.get('recentSearches') || []);
    var low = q.toLowerCase();
    list = list.filter(function (x) { return x.toLowerCase() !== low; });
    list.unshift(q);
    App.store.set('recentSearches', cleanRecentSearches(list));
  }
  function recentSearchesHTML() {
    var raw = App.store.get('recentSearches') || [];
    var list = cleanRecentSearches(raw);
    if (list.length !== raw.length) App.store.set('recentSearches', list);
    if (!list.length) return '';
    return '<div class="group"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px"><h3 style="margin:0">Recent searches</h3>' +
      '<button class="btn-outline" data-action="clear-recent-searches" style="padding:5px 10px;font-size:11.5px">Clear</button></div>' +
      list.map(function (q) {
        return '<button class="setrow" data-action="recent-search" data-q="' + esc(q) + '"><span class="mid"><span class="t">🕐 ' + esc(q) + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('') + '</div>';
  }
  function emptySearchHTML(hint) {
    // Empty search box: show recent searches if there are any, else the hint.
    var rec = recentSearchesHTML();
    if (rec) return rec;
    return '<div class="empty"><div class="big">🔍</div>' + hint + '</div>';
  }
  // jm-v241: search returns EVERY match for any query; the headings
  // show the true totals and rendering is paged with "Show more"
  // (songs 100 at a time, singers/albums/lyrics 20) so a short query
  // like "sh" is not silently capped at half its results. Page sizes
  // reset whenever the query (or search context) changes.
  function searchPageState(q, ctx) {
    var key = ctx + '|' + q;
    if (!App._searchPage || App._searchPage.key !== key) {
      App._searchPage = { key: key, songs: 100, singers: 20, lyrics: 20, albums: 20 };
    }
    return App._searchPage;
  }
  function searchMoreBtn(kind, total, shown) {
    if (shown >= total) return '';
    return '<button class="btn block" data-action="show-more-search" data-kind="' + kind +
      '" style="margin-top:12px">Show more (' + (total - shown) + ' more of ' + total + ')</button>';
  }
  function searchResultsHTML(q) {
    // Contextual search: from Settings search settings; from a singers /
    // albums / songs list search that list; everywhere else the global
    // song search.
    var from = App._searchFrom || {};
    if (from.route === 'settings') return settingsSearchHTML(q);
    if (from.route === 'list' && from.arg && from.arg[0] === 'singers') {
      if (!q.trim()) return emptySearchHTML('Search singers…');
      var sa = App.catalog.matchArtists(
        App.catalog.visibleArtists(App.store.get('voiceFilter'), App.store.get('hiddenArtists')), q);
      if (!sa.length) return '<div class="empty">No singer matches “' + esc(q) + '”.</div>';
      var spg = searchPageState(q, 'singers');
      return '<div class="group"><h3>Singers (' + sa.length + ')</h3>' + sa.slice(0, spg.singers).map(function (a) {
        return '<button class="artistrow" data-singer="' + esc(a.id) + '"><img loading="lazy" src="' + esc(a.thumb || '') + '" alt=""><span style="flex:1"><span class="t" style="display:block">' + esc(a.n) + '</span><span class="s" style="display:block">' + esc(a.h || '') + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('') + searchMoreBtn('singers', sa.length, Math.min(spg.singers, sa.length)) + '</div>';
    }
    if (from.route === 'list' && from.arg && from.arg[0] === 'albums') {
      if (!q.trim()) return emptySearchHTML('Search albums…');
      var al = App.catalog.visibleAlbums().filter(function (x) {
        return App.catalog.matchesQuery(q, x.name + ' ' + x.artist);
      });
      if (!al.length) return '<div class="empty">No album matches “' + esc(q) + '”.</div>';
      var apg = searchPageState(q, 'albums');
      return '<div class="group"><h3>Albums (' + al.length + ')</h3>' + al.slice(0, apg.albums).map(function (x) {
        return '<button class="setrow" data-album="' + esc(x.artistId + '/' + x.name) + '"><img src="' + esc(thumbSmallUrl(x.cover)) + '" style="width:52px;height:52px;border-radius:10px;object-fit:cover;background:var(--card2)"><span class="mid"><span class="t">' + esc(x.name) + '</span><span class="s">' + esc(x.artist) + ' • ' + x.count + ' songs</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('') + searchMoreBtn('albums', al.length, Math.min(apg.albums, al.length)) + '</div>';
    }
    if (from.route === 'list' && from.arg && ['genre', 'quickpicks', 'latest', 'mix', 'videos', 'featured'].indexOf(from.arg[0]) !== -1 && App._lastList && App._lastList.length) {
      if (!q.trim()) return emptySearchHTML('Search songs in this list…');
      var lr = App._lastList.filter(function (sg) {
        // v1.36 (#60): song objects have title/artist/artistHebrew/
        // album — the old code read sg.t/sg.a/sg.h, which do not exist,
        // so every in-list search returned nothing. Only real list/
        // kinds are searched here (playlist/favorites/downloads are
        // separate routes, not list kinds). Folded matching, so a
        // Latin query finds the Hebrew name and the other way round.
        return App.catalog.matchesQuery(q,
          (sg.title || '') + ' ' + (sg.artist || '') + ' ' + (sg.artistHebrew || '') + ' ' + (sg.album || ''));
      });
      if (!lr.length) return '<div class="empty">No song in this list matches “' + esc(q) + '”.</div>';
      return '<div class="group"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><h3 style="margin:0">Songs in this list (' + lr.length + ')</h3>' + listToolsInlineHTML() + '</div>' + songListHTML(lr, lr, { showFav: true }) + '</div>';
    }
    if (!q.trim()) return emptySearchHTML('Search by song title (English or Hebrew),<br>singer, album name, or a line of lyrics.');
    var res = App.catalog.search(q, App.store.get('voiceFilter'), App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
    App._lastList = res;
    // Stream E: lyrics search — songs whose bundled lyrics contain the
    // typed line. Same women / hidden / Acapella filters as song search.
    // jm-v164: lyrics load lazily in the background — make sure they are
    // loading so a lyrics search finds them (the next keystroke picks
    // them up once they arrive).
    try { App.catalog.ensureLyrics(); } catch (e) {}
    var lyr = App.catalog.searchLyrics(q, App.store.get('voiceFilter'), App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
    // v1.22: when Acapella Only is on, most singers are hidden — say so,
    // or a plain singer like Chaim Horowitz looks "missing" with no clue why.
    if (!res.length && !lyr.length) return '<div class="empty">No results for “' + esc(q) + '”.<br>Try a singer or album name.' + (App.catalog.acapellaOnly ? '<br>Acapella Only is on — turn it off in Settings to see every singer.' : (App.catalog.noAcapella ? '<br>No Acapella is on — turn it off in Settings to see every singer.' : '')) + '</div>';
    var artists = App.catalog.matchArtists(
      App.catalog.visibleArtists(App.store.get('voiceFilter'), App.store.get('hiddenArtists')), q);
    var pg = searchPageState(q, 'global');
    var h = '';
    if (artists.length) {
      h += '<div class="group"><h3>Singers (' + artists.length + ')</h3>' + artists.slice(0, pg.singers).map(function (a) {
        return '<button class="artistrow" data-singer="' + esc(a.id) + '"><img loading="lazy" src="' + esc(a.thumb || '') + '" alt=""><span style="flex:1"><span class="t" style="display:block">' + esc(a.n) + '</span><span class="s" style="display:block">' + esc(a.h || '') + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
      }).join('') + searchMoreBtn('singers', artists.length, Math.min(pg.singers, artists.length)) + '</div>';
    }
    if (res.length) {
      h += '<div class="group"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><h3 style="margin:0">Songs (' + res.length + ')</h3>' + listToolsInlineHTML() + '</div>' + songListHTML(res.slice(0, pg.songs), res, { showFav: true }) + searchMoreBtn('songs', res.length, Math.min(pg.songs, res.length)) + '</div>';
    }
    // Stream E: matching lyric lines — tap a row to play the song, tap
    // the 🎤 to play it and open its lyrics.
    if (lyr.length) {
      h += '<div class="group"><h3>Lyrics (' + lyr.length + ')</h3><div class="vlist">' + lyr.slice(0, pg.lyrics).map(function (m) {
        var line = App.catalog.lyricsLineFor ? App.catalog.lyricsLineFor(m) : (m.line || '');
        var snip = line.length > 70 ? line.slice(0, 70) + '…' : line;
        return '<button class="songrow" data-play="' + esc(m.song.videoId) + '">' +
          '<img loading="lazy" src="' + esc(thumb(m.song)) + '" alt="">' +
          '<span class="mid"><span class="t">' + esc(m.song.title) + '</span>' +
          '<span class="s" style="display:block">' + esc(m.song.artist) + ' • “' + esc(snip) + '”</span></span>' +
          '<span class="lyr-mic" data-action="open-lyrics-for" data-song="' + esc(m.song.videoId) + '" title="Lyrics">🎤</span></button>';
      }).join('') + '</div>' + searchMoreBtn('lyrics', lyr.length, Math.min(pg.lyrics, lyr.length)) + '</div>';
    }
    return h;
  }

  /* ---------- song recognition (AudD) ----------
     "Recognize a song" on the Search screen: record ~12 seconds, send
     it to AudD, show title/artist, and offer the matching catalog
     song (women/hidden/acapella filters apply, same as search).
     Recording: native bridge first when present —
     JM.recordAudio(seconds, callbackName) [or the older name
     JM.recordAudioBase64] must invoke window[callbackName] with a
     base64 string, a data URL, {base64, mimeType}, or an error
     string starting "ERROR"; a returned Promise/string is also
     accepted. Otherwise web getUserMedia + MediaRecorder.
     Token: Settings "Song recognition token" (store auddToken);
     empty uses AudD's shared 'test' token, which has a small limit. */
  function base64ToBlob(b64, mime) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || 'audio/wav' });
  }
  function recordNativeAudio(seconds) {
    return new Promise(function (resolve, reject) {
      var jm = window.JM || {};
      var fn = (typeof jm.recordAudio === 'function') ? jm.recordAudio
        : (typeof jm.recordAudioBase64 === 'function') ? jm.recordAudioBase64 : null;
      if (!fn) { reject(new Error('no-native-recorder')); return; }
      var cbName = '__jmRecognizeCb' + Date.now();
      var done = false;
      var timer = setTimeout(function () { finish(new Error('Recording timed out')); }, (seconds + 20) * 1000);
      function finish(err, val) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
        if (err) reject(err); else resolve(val);
      }
      function handle(val) {
        if (val == null || val === '') { finish(new Error('No audio was recorded')); return; }
        if (typeof val === 'object') {
          if (val.error) { finish(new Error(String(val.error))); return; }
          val = val.base64 || val.data || '';
          if (!val) { finish(new Error('No audio was recorded')); return; }
          handle(val);
          return;
        }
        val = String(val);
        if (/^error[:\s]/i.test(val)) { finish(new Error(val.replace(/^error[:\s]*/i, ''))); return; }
        var mime = 'audio/wav', b64 = val;
        var m = val.match(/^data:([^;,]+)[^,]*,(.*)$/);
        if (m) { mime = m[1]; b64 = m[2]; }
        try { finish(null, base64ToBlob(b64, mime)); }
        catch (e) { finish(new Error('The recording could not be read')); }
      }
      window[cbName] = handle;
      try {
        var ret = fn.call(jm, seconds, cbName);
        if (ret && typeof ret.then === 'function') ret.then(handle, function (e) { finish(e instanceof Error ? e : new Error(String(e || 'Recording failed'))); });
        else if (typeof ret === 'string' && ret) handle(ret);
      } catch (e) { finish(e); }
    });
  }
  function recordWebAudio(seconds) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
        typeof MediaRecorder === 'undefined') {
      return Promise.reject(new Error('no-web-recorder'));
    }
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      return new Promise(function (resolve, reject) {
        var mime = '';
        ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].forEach(function (m) {
          if (!mime && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) mime = m;
        });
        var rec;
        try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
        catch (e) { stream.getTracks().forEach(function (t) { t.stop(); }); reject(e); return; }
        var chunks = [];
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onerror = function () {
          stream.getTracks().forEach(function (t) { t.stop(); });
          reject(new Error('Recording failed'));
        };
        rec.onstop = function () {
          stream.getTracks().forEach(function (t) { t.stop(); });
          resolve(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' }));
        };
        rec.start();
        setTimeout(function () { try { rec.stop(); } catch (e) {} }, seconds * 1000);
      });
    });
  }
  function recognizeErrorText(err) {
    var msg = String((err && err.message) || err || '');
    if (/not-allowed|permission|denied|blocked/i.test(msg) || (err && err.name === 'NotAllowedError')) {
      return 'Microphone is blocked — allow it to recognize a song.';
    }
    if (/no-native-recorder|no-web-recorder|not supported/i.test(msg)) {
      return 'Recording is not supported here — try the Android app or Chrome.';
    }
    if (/limit|quota|too many/i.test(msg)) {
      return 'The recognition limit was reached — add your own AudD token in Settings, or try again later.';
    }
    if (/network|fetch|failed to fetch/i.test(msg)) return 'Recognition needs an internet connection.';
    return msg || 'Recognition did not work — try again.';
  }
  // jm-v244: the recognize result box must never stick around.
  // It clears on typing/searching, leaving Search, its own ✕, and
  // by itself after 10 seconds. Clearing also cancels a result
  // that is still on its way (generation check in recognizeSong).
  var _recognizeDismissTimer = null;
  function clearRecognizeResult() {
    App._recognizeGen = (App._recognizeGen || 0) + 1;
    if (_recognizeDismissTimer) { clearTimeout(_recognizeDismissTimer); _recognizeDismissTimer = null; }
    var box = document.getElementById('recognize-result');
    if (box) box.innerHTML = '';
  }
  function showRecognizeResult(html, autoDismiss) {
    var box = document.getElementById('recognize-result');
    if (!box) return;
    if (_recognizeDismissTimer) { clearTimeout(_recognizeDismissTimer); _recognizeDismissTimer = null; }
    box.innerHTML = '<div class="recognize-wrap">' + html +
      '<button class="recognize-close" data-action="recognize-dismiss" aria-label="Close">\u2715</button></div>';
    if (autoDismiss) {
      _recognizeDismissTimer = setTimeout(function () {
        _recognizeDismissTimer = null;
        var b = document.getElementById('recognize-result');
        if (b) b.innerHTML = '';
      }, 10000);
    }
  }
  function recognizeSong() {
    if (App._recognizing) return;
    var box = document.getElementById('recognize-result');
    var btn = document.querySelector('[data-action="recognize-song"]');
    var seconds = 12; // longer listen = better fingerprint in a noisy room
    var gen = (App._recognizeGen = (App._recognizeGen || 0) + 1);
    App._recognizing = true;
    if (btn) { btn.disabled = true; btn.textContent = '🎧 Listening… ' + seconds; }
    if (box) showRecognizeResult('<div class="recognize-box">Listening… hold the phone near the music.</div>', false);
    var left = seconds;
    var tick = setInterval(function () {
      left--;
      if (btn && left > 0) btn.textContent = '🎧 Listening… ' + left;
    }, 1000);
    function finish(html) {
      clearInterval(tick);
      App._recognizing = false;
      if (btn) { btn.disabled = false; btn.textContent = '🎧 Recognize a song'; }
      // Cleared while listening (typed, searched, left) — stay gone.
      if (gen === App._recognizeGen) showRecognizeResult(html, true);
    }
    var hasNative = !!(window.JM && (typeof window.JM.recordAudio === 'function' ||
      typeof window.JM.recordAudioBase64 === 'function'));
    (hasNative ? recordNativeAudio(seconds) : recordWebAudio(seconds)).then(function (blob) {
      if (btn) btn.textContent = '🎧 Checking…';
      if (box && gen === App._recognizeGen) showRecognizeResult('<div class="recognize-box">Checking what song this is…</div>', false);
      var token = String(App.store.get('auddToken') || '').trim() || 'test';
      var ext = /mp4|m4a/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : /wav/.test(blob.type) ? 'wav' : 'webm';
      var fd = new FormData();
      fd.append('api_token', token);
      fd.append('file', blob, 'recognize.' + ext);
      fd.append('return', 'apple_music,spotify');
      return fetch('https://api.audd.io/', { method: 'POST', body: fd });
    }).then(function (r) {
      return r.json().catch(function () { throw new Error('Recognition service did not answer — try again.'); });
    }).then(function (data) {
      if (!data || data.status === 'error') {
        var em = (data && data.error && (data.error.error_message || data.error.message)) || '';
        throw new Error(em || 'Recognition did not work — try again.');
      }
      var res = data.result;
      if (!res || !res.title) {
        finish('<div class="recognize-box">No match found. Hold the phone closer to the music and try a louder part. ' +
          'Some songs, especially chasidish ones not on Spotify or Apple Music, are not in the recognition database at all.</div>');
        return;
      }
      var title = res.title, artist = res.artist || '';
      // Match against the catalog with the usual filters on.
      var vf = App.store.get('voiceFilter'), hid = App.store.get('hiddenSongs'), hidA = App.store.get('hiddenArtists');
      var hits = App.catalog.search(artist + ' ' + title, vf, hid, hidA, 100);
      if (!hits.length) hits = App.catalog.search(title, vf, hid, hidA, 100);
      hits = hits.filter(function (s) {
        return App.catalog.matchesQuery(title, s.title) ||
          (artist && App.catalog.matchesQuery(artist, s.artist + ' ' + s.artistHebrew));
      });
      var html = '<div class="recognize-box"><div class="recognize-title">🎧 ' + esc(title) + '</div>' +
        (artist ? '<div class="recognize-artist">' + esc(artist) + (res.album ? ' • ' + esc(res.album) : '') + '</div>' : '');
      if (hits.length) {
        App._lastList = hits;
        html += '<button class="btn block" data-play="' + esc(hits[0].videoId) + '">▶ Play in Jewish Music</button>' +
          '<div class="recognize-artist" style="margin-top:8px">' + esc(hits[0].title) + ' — ' + esc(hits[0].artist) + '</div>';
      } else {
        html += '<div class="recognize-artist" style="margin-top:8px">Not found in Jewish Music' +
          (vf === 'hide-women' ? ' (women’s voices are hidden)' : '') + '.</div>';
      }
      html += '<button class="btn ghost block" data-action="recognize-search" data-q="' +
        esc((artist + ' ' + title).trim()) + '">Search the catalog</button></div>';
      finish(html);
    }).catch(function (err) {
      var rmsg = recognizeErrorText(err);
      finish('<div class="recognize-box">' + esc(rmsg) +
        (rmsg.indexOf('Microphone is blocked') === 0
          ? '<button class="btn block" style="margin-top:10px" data-action="mic-open-settings">Open Settings</button>' : '') +
        '</div>');
    });
  }

  /* ---------- Chromecast (web sender) ----------
     Cast button on Now Playing. The Google Cast Web Sender SDK is
     loaded lazily on first tap; the default media receiver plays a
     direct audio stream URL. Our songs normally play from YouTube
     (web iframe / native resolver), which exposes NO stream URL to
     JS — so until a resolver hands one over (player.getStreamUrl:
     song.streamUrl, or a bridge getStreamUrl/resolveStreamUrl),
     tapping Cast says so plainly instead of opening a picker that
     cannot play anything. In the Android APK WebView the button is
     hidden unless the native side adds its own cast bridge
     (JM.startCast). Play/pause/seek sync both ways while connected;
     when a cast song finishes, the next queue song is cast. */
  function castSvg(size) {
    return '<svg width="' + (size || 22) + '" height="' + (size || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M3 12a9 9 0 0 1 9 9"/><path d="M3 16a5 5 0 0 1 5 5"/><circle cx="3.5" cy="20.5" r="1" fill="currentColor" stroke="none"/></svg>';
  }
  function isAndroidApp() {
    return !!(App.player && App.player.native && window.JM &&
      typeof window.JM.getAssetText === 'function');
  }
  function castButtonHTML() {
    if (isAndroidApp() && !(window.JM && (typeof window.JM.startCast === 'function' || typeof window.JM.getStreamUrl === 'function'))) return '';
    var on = !!(App._cast && App._cast.connected);
    return '<button data-action="cast" title="Chromecast" class="' + (on ? 'on' : '') + '">' +
      '<span class="npi">' + castSvg(22) + '</span><span class="npl">Cast</span></button>';
  }
  function pipButtonHTML() {
    if (!(window.JM && typeof window.JM.isPipSupported === 'function' && window.JM.isPipSupported())) return '';
    if (!App.player || App.player.mode !== 'video') return '';
    return '<button data-action="pip" title="Picture in picture"><span class="npi">⧉</span><span class="npl">PiP</span></button>';
  }
  function refreshCastButton() {
    var b = document.querySelector('[data-action="cast"]');
    if (b) b.classList.toggle('on', !!(App._cast && App._cast.connected));
  }
  function loadCastSdk() {
    if (window.cast && window.cast.framework && window.chrome && window.chrome.cast) {
      return Promise.resolve();
    }
    if (App._castSdkPromise) return App._castSdkPromise;
    App._castSdkPromise = new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('cast-sdk-timeout')); }, 12000);
      window.__onGCastApiAvailable = function (available) {
        clearTimeout(timer);
        if (available) resolve();
        else reject(new Error('cast-unavailable'));
      };
      var sc = document.createElement('script');
      sc.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
      sc.onerror = function () { clearTimeout(timer); reject(new Error('cast-sdk-load')); };
      document.head.appendChild(sc);
    });
    App._castSdkPromise.catch(function () { App._castSdkPromise = null; });
    return App._castSdkPromise;
  }
  function castContentType(url, hinted) {
    if (hinted) return hinted;
    if (/\.mp3(\?|$)/i.test(url)) return 'audio/mpeg';
    if (/\.ogg(\?|$)/i.test(url)) return 'audio/ogg';
    if (/\.webm(\?|$)/i.test(url)) return 'audio/webm';
    if (/\.wav(\?|$)/i.test(url)) return 'audio/wav';
    return 'audio/mp4'; // .m4a/.mp4 and most resolved YouTube audio
  }
  function castLoadSong(song, startAt, autoplay) {
    var cast = App._cast;
    if (!cast || !cast.session || !song) return Promise.reject(new Error('no-cast-session'));
    return App.player.getStreamUrl(song).then(function (stream) {
      if (!stream || !stream.url) throw new Error('no-stream-url');
      var mediaInfo = new chrome.cast.media.MediaInfo(stream.url, castContentType(stream.url, stream.contentType));
      mediaInfo.metadata = new chrome.cast.media.MusicTrackMediaMetadata();
      mediaInfo.metadata.title = song.title || '';
      mediaInfo.metadata.artist = song.artist || '';
      mediaInfo.metadata.albumName = song.album || '';
      if (song.thumb) mediaInfo.metadata.images = [new chrome.cast.Image(song.thumb)];
      mediaInfo.duration = song.duration || undefined;
      var request = new chrome.cast.media.LoadRequest(mediaInfo);
      request.currentTime = Math.max(0, startAt || 0);
      request.autoplay = autoplay !== false;
      cast.songId = song.videoId;
      cast.endedHandledFor = null;
      return cast.session.loadMedia(request);
    });
  }
  function initCastFramework() {
    var cast = App._cast || (App._cast = { connected: false, session: null, songId: null });
    if (cast.frameworkReady) return cast;
    var ctx = window.cast.framework.CastContext.getInstance();
    ctx.setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
    });
    cast.remotePlayer = new window.cast.framework.RemotePlayer();
    cast.controller = new window.cast.framework.RemotePlayerController(cast.remotePlayer);
    var RP = window.cast.framework.RemotePlayerEventType;
    cast.controller.addEventListener(RP.IS_CONNECTED_CHANGED, function () {
      cast.connected = !!cast.remotePlayer.isConnected;
      cast.session = ctx.getCurrentSession();
      refreshCastButton();
      if (!cast.connected) {
        // Cast ended: hand playback back to the phone at the same spot.
        var pos = cast.lastPosition || 0, wasPlaying = cast.lastPlaying;
        cast.songId = null;
        if (App.player && App.player.current && wasPlaying) {
          App.player.seekTo(pos);
          App.player.resume();
        }
        toast('Casting stopped');
      }
    });
    cast.controller.addEventListener(RP.IS_PAUSED_CHANGED, function () {
      if (!cast.connected || !App.player) return;
      cast.lastPlaying = !cast.remotePlayer.isPaused;
      App.player.playing = cast.lastPlaying;
      updateProgressUI();
    });
    cast.controller.addEventListener(RP.CURRENT_TIME_CHANGED, function () {
      if (!cast.connected || !App.player) return;
      cast.lastPosition = cast.remotePlayer.currentTime || 0;
      App.player.position = cast.lastPosition;
      if (cast.remotePlayer.duration) App.player.duration = cast.remotePlayer.duration;
      updateProgressUI();
    });
    cast.controller.addEventListener(RP.PLAYER_STATE_CHANGED, function () {
      if (!cast.connected) return;
      var st = cast.remotePlayer.playerState;
      var idleReason = cast.remotePlayer.idleReason;
      if (!idleReason && cast.session && cast.session.getMediaSession) {
        var ms = cast.session.getMediaSession();
        idleReason = ms && ms.idleReason;
      }
      if (st === 'IDLE' && idleReason === 'FINISHED' && cast.songId &&
          cast.endedHandledFor !== cast.songId) {
        cast.endedHandledFor = cast.songId;
        // Next queue song goes to the TV; local playback stays paused.
        var p = App.player;
        if (p && p.queue && p.index + 1 < p.queue.length) {
          p.index++;
          p.current = p.queue[p.index];
          p.position = 0;
          p.duration = p.current.duration || 0;
          if (App.route === 'nowplaying') App.renderNowPlaying(true);
          App.updateMiniPlayer();
          castLoadSong(p.current, 0, true).catch(function () {
            toast('Next song could not be cast');
          });
        }
      }
    });
    cast.frameworkReady = true;
    return cast;
  }
  function startCast() {
    var p = App.player;
    if (!p || !p.current) { toast('Pick a song first, then cast it'); return; }
    // Native cast bridge (future APK): hand it the song and stop here.
    if (isAndroidApp() && window.JM && typeof window.JM.startCast === 'function') {
      try { window.JM.startCast(p.current.videoId, p.current.title || '', p.current.artist || ''); }
      catch (e) { toast('Casting did not start'); }
      return;
    }
    if (App._cast && App._cast.connected) {
      var name = '';
      try { name = App._cast.session.getCastDevice().friendlyName || ''; } catch (e) {}
      showSheet('<h3 style="margin-bottom:6px">Casting' + (name ? ' to ' + esc(name) : '') + '</h3>' +
        '<p style="color:var(--muted);margin-bottom:12px">' + esc(p.current.title || '') + ' — ' + esc(p.current.artist || '') + '</p>' +
        '<button class="setrow" data-action="cast-stop"><span class="mid"><span class="t">Stop casting</span></span></button>');
      return;
    }
    var song = p.current, startAt = p.position || 0, wasPlaying = p.playing;
    toast('Looking for Chromecast…');
    p.getStreamUrl(song).then(function (stream) {
      if (!stream || !stream.url) {
        toast('This song plays from YouTube here, so it can’t be sent to Chromecast yet');
        return null;
      }
      return loadCastSdk().then(function () {
        var cast = initCastFramework();
        var ctx = window.cast.framework.CastContext.getInstance();
        return ctx.requestSession().then(function () {
          cast.session = ctx.getCurrentSession();
          cast.connected = !!cast.session;
          cast.lastPlaying = wasPlaying;
          cast.lastPosition = startAt;
          refreshCastButton();
          return castLoadSong(song, startAt, wasPlaying).then(function () {
            p.pause(); // the TV plays it now, not the phone
            p.playing = wasPlaying;
            p.position = startAt;
            updateProgressUI();
            toast('Casting to TV');
          });
        });
      });
    }).catch(function (err) {
      var msg = String((err && err.message) || err || '');
      if (/cancel/i.test(msg)) return; // user closed the picker
      if (/cast-unavailable|cast-sdk|no devices|session_error/i.test(msg)) {
        toast('No Chromecast found — check the TV is on and on the same Wi-Fi');
      } else if (/no-stream-url/.test(msg)) {
        toast('This song plays from YouTube here, so it can’t be sent to Chromecast yet');
      } else {
        toast('Casting did not start');
      }
    });
  }
  // While casting, play/pause and seek go to the TV, not the phone.
  function castTogglePlay() {
    var cast = App._cast;
    if (!cast || !cast.connected || !cast.controller) return false;
    cast.controller.playOrPause();
    return true;
  }
  function castSeek(sec) {
    var cast = App._cast;
    if (!cast || !cast.connected || !cast.controller) return false;
    cast.remotePlayer.currentTime = Math.max(0, sec || 0);
    cast.controller.seek();
    cast.lastPosition = Math.max(0, sec || 0);
    if (App.player) App.player.position = cast.lastPosition;
    updateProgressUI();
    return true;
  }

  Screens.search = function () {
    // v1.22: type="text" (not "search") — the browser's own little blue clear
    // x on type="search" showed next to the app's ✕ button, so there were two.
    var from = App._searchFrom || {};
    var ph = 'Song, singer, or album…';
    if (from.route === 'settings') ph = 'Search settings…';
    else if (from.route === 'list' && from.arg && from.arg[0] === 'singers') ph = 'Search singers…';
    else if (from.route === 'list' && from.arg && from.arg[0] === 'albums') ph = 'Search albums…';
    else if (from.route === 'list') ph = 'Search songs in this list…';
    // Stream E: voice search mic — only when the browser supports
    // SpeechRecognition; never a dead button.
    var micBtn = (window.JMVoice && window.JMVoice.isSupported()) ? '<button class="micbtn" data-action="voice-search" aria-label="Voice search">🎤</button>' : '';
    // Song recognition: not in the Settings-search context.
    var recognizeBtn = from.route === 'settings' ? '' :
      '<button class="btn ghost block recognize-btn" data-action="recognize-song">🎧 Recognize a song</button>' +
      '<div id="recognize-result"></div>';
    return '<div class="searchbar">🔍<input id="search-input" type="text" placeholder="' + ph + '" autocomplete="off">' +
      micBtn +
      '<button class="clr" data-action="clear-search">✕</button></div>' +
      recognizeBtn +
      '<div id="search-results">' + searchResultsHTML(App.searchQ) + '</div>';
  };

  /* ---------- library / playlists / favorites / downloads / queue ---------- */
  Screens.library = function () {
    var st = App.store, c = App.catalog;
    var favCount = Object.keys(st.get('favorites')).length;
    var dlCount = Object.keys(st.get('downloads')).length;
    var plCount = st.get('playlists').length;
    // Recently Played shows each song ONCE — playing the same song again
    // moves it to the top instead of showing it five times in a row.
    var _seenHist = {};
    var hist = st.get('history').filter(function (h) { if (_seenHist[h.videoId]) return false; _seenHist[h.videoId] = 1; return true; }).slice(0, 8).map(function (h) { return c.songById(h.videoId); }).filter(Boolean);
    App._lastList = hist;
    // Pills only — All Singers and All Albums are pills at the top now,
    // and the rows below that repeated them are gone (no doubles).
    var singerCount = c.visibleArtists(st.get('voiceFilter'), st.get('hiddenArtists')).length;
    var albumCount = c.visibleAlbums().length;
    return '<div class="statgrid">' +
      '<button class="stat" data-nav="favorites"><span class="n">' + heartSvg(true, 20) + ' ' + favCount + '</span><span class="l" style="display:block">Favorites</span></button>' +
      '<button class="stat" data-nav="playlists"><span class="n">▤ ' + plCount + '</span><span class="l" style="display:block">Playlists</span></button>' +
      // jm-v204: Import a playlist lives in Library too (the Playlists
      // screen already links it) — paste "Artist - Song", one per line.
      '<button class="stat" data-nav="import"><span class="n">＋</span><span class="l" style="display:block">Import a playlist</span></button>' +
      '<button class="stat" data-nav="downloads"><span class="n">⬇ ' + dlCount + '</span><span class="l" style="display:block">Downloads</span></button>' +
      '<button class="stat" data-nav="activity"><span class="n">◷</span><span class="l" style="display:block">Activity</span></button>' +
      '<button class="stat" data-nav="year"><span class="n">📅 ' + new Date().getFullYear() + '</span><span class="l" style="display:block">Your Year</span></button>' +
      '<button class="stat" data-nav="stats"><span class="n">📊</span><span class="l" style="display:block">All-time Stats</span></button>' +
      '<button class="stat" data-nav="taste"><span class="n">♥</span><span class="l" style="display:block">Your Taste</span></button>' +
      '<button class="stat" data-nav="list/singers"><span class="n">♪ ' + singerCount + '</span><span class="l" style="display:block">All Singers</span></button>' +
      '<button class="stat" data-nav="list/albums"><span class="n">▦ ' + albumCount.toLocaleString() + '</span><span class="l" style="display:block">All Albums</span></button></div>' +
      (hist.length ? '<div class="group"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><h3 style="margin:0">Recently Played</h3>' + listToolsInlineHTML() + '</div>' + songListHTML(hist, hist, { showFav: true }) + '</div>' : '');
  };

  Screens.playlists = function () {
    var pls = App.store.get('playlists');
    var h = '<div style="display:flex;gap:10px;margin-bottom:14px"><input id="new-pl-name" class="txt" style="flex:1" placeholder="New playlist name…"><button class="btn" data-action="create-playlist">Create</button></div>' +
      '<div style="display:flex;gap:10px;margin-bottom:14px"><button class="btn ghost" style="flex:1" data-action="export-playlists">⬆ Export</button>' +
      '<label class="btn ghost" style="flex:1;cursor:pointer">⬇ Import<input type="file" accept=".json,application/json" style="display:none" id="import-file"></label></div>' +
      '<button class="btn ghost block" style="margin-bottom:14px" data-nav="import">＋ Import a playlist — paste YouTube links or song titles</button>';
    if (!pls.length) h += '<div class="empty"><div class="big">▤</div>No playlists yet.<br>Create one above — as many as you want.</div>';
    h += pls.map(function (p) {
      var first = p.songs[0] ? App.catalog.songById(p.songs[0]) : null;
      return '<button class="setrow" data-nav="playlist/' + esc(p.id) + '"><img src="' + esc(first ? thumb(first) : '') + '" style="width:52px;height:52px;border-radius:10px;object-fit:cover;background:var(--card2)"><span class="mid"><span class="t">' + esc(p.name) + '</span><span class="s">' + p.songs.length + ' songs</span></span><span class="chev">' + chevSvg() + '</span></button>';
    }).join('');
    return h;
  };

  // Import a playlist from another app: paste YouTube links or song
  // titles (one per line), or pick an .m3u file. Each line is matched
  // against the catalog — by videoId from a YouTube URL, or by
  // title (+ artist) fuzzy match — and a new playlist is created from
  // the matches. Matching respects the women's-voices filter, hidden
  // songs/artists and Acapella Only (via catalog.search).
  Screens.import = function () {
    return '<h2 style="font-size:22px;margin:6px 0 4px">Import a playlist</h2>' +
      '<div style="color:var(--muted);line-height:1.7;margin-bottom:12px">' +
      '<b style="color:var(--text)">How it works:</b><br>' +
      '1. Write your list, one song per line, like this: <b style="color:var(--text)">Artist - Song</b><br>' +
      '2. Paste it in the box below and tap <b style="color:var(--text)">Match songs</b>.<br>' +
      '3. Songs found in the catalog are listed. Ones not found are listed too, so you can fix the spelling and try again.<br>' +
      '4. Tap <b style="color:var(--text)">Create playlist</b> to save the matched songs as a playlist.<br>' +
      'YouTube links work too, one per line. A screenshot can’t be read — paste the text instead.</div>' +
      '<label class="fl">Playlist name</label><input id="import-name" class="txt" placeholder="Imported playlist">' +
      '<label class="fl">YouTube links or song titles (one per line)</label>' +
      '<textarea id="import-lines" class="txt" rows="8" style="min-height:140px" placeholder="https://www.youtube.com/watch?v=…\nMordechai Shapiro - Hamelech\n…"></textarea>' +
      '<div style="display:flex;gap:10px;margin:12px 0"><button class="btn" style="flex:1" data-action="import-match">Match songs</button>' +
      '<label class="btn ghost" style="flex:1;cursor:pointer;text-align:center">Pick .m3u file<input type="file" accept=".m3u,.m3u8" style="display:none" id="import-m3u"></label></div>' +
      '<div id="import-results"></div>';
  };

  Screens.playlist = function (arg) {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var p = App.store.playlist(arg[0]);
    if (!p) return '<div class="empty">Playlist not found.</div>';
    var songs = p.songs.map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
    App._lastList = songs;
    return '<h2 style="font-size:22px;margin:6px 0 4px">' + esc(p.name) + '</h2>' +
      '<div style="color:var(--muted);margin-bottom:12px">' + songs.length + ' songs</div>' +
      (songs.length ? '<button class="btn block" style="margin-bottom:10px" data-action="play-all">▶ Play playlist</button>' +
        '<div style="display:flex;gap:10px;margin-bottom:10px">' +
        (App.player.native ? '<button class="btn ghost" style="flex:1" data-action="download-all">⬇ Download all</button>' : '') +
        '<button class="btn ghost" style="flex:1" data-action="share-playlist" data-pl="' + esc(p.id) + '">↗ Share playlist</button>' +
        '<button class="btn ghost" style="flex:1" data-action="share-playlist-card" data-pl="' + esc(p.id) + '">▦ Share as card</button></div>' : '') +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:10px">' + sortBtn() + selectBtn() + '</div>' +
      '<div class="vlist">' + applyListSort(songs).map(function (s, i) {
        return songRow(s, songs, { index: i + 1 }) +
          '<button class="setrow" style="margin:-4px 0 6px" data-action="remove-from-playlist" data-pl="' + esc(p.id) + '" data-song="' + esc(s.videoId) + '"><span class="mid"><span class="t" style="color:var(--muted);font-weight:500">Remove from this playlist</span></span></button>';
      }).join('') + '</div>' +
      '<button class="btn danger block" data-action="delete-playlist" data-pl="' + esc(p.id) + '">Delete playlist</button>';
  };

  // (Screens.shared lives in the Stream F section below, reconciled
  // with Stream B: one definition, filter-respecting.)
  Screens.favorites = function () {
    var ids = Object.keys(App.store.get('favorites'));
    var songs = ids.map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
    App._lastList = songs;
    if (!songs.length) return '<div class="empty"><div class="big">' + heartSvg(false, 44) + '</div>No favorites yet.<br>Tap the heart on any song.</div>';
    return '<button class="btn block" style="margin-bottom:10px" data-action="play-all">▶ Play favorites</button>' +
      listToolsHTML() +
      songListHTML(songs, songs, { showFav: true });
  };

  Screens.downloads = function () {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var st = App.store;
    var ids = Object.keys(st.get('downloads'));
    var songs = ids.map(function (id) { return App.catalog.songById(id); }).filter(Boolean);
    // v1.16: the real size from the native bridge — the old code showed a
    // made-up "~5 MB per song" estimate. Falls back to the estimate only
    // when the bridge reports nothing.
    var bytes = App.player.native ? (App.player._call('getDownloadSize') || 0) : 0;
    var sizeTxt = bytes > 0 ? (bytes / 1048576).toFixed(1) + ' MB' : (ids.length ? 'about ' + (ids.length * 5) + ' MB' : '0 MB');
    return '<div class="group"><h3>Storage</h3>' +
      '<button class="setrow" data-action="clear-cache"><span class="ic">🗑</span><span class="mid"><span class="t">Clear cache</span><span class="s">Downloads use ' + sizeTxt + '</span></span><span class="chev">' + chevSvg() + '</span></button></div>' +
      '<div class="group"><h3>Offline</h3>' +
      '<div class="setrow"><span class="mid"><span class="t">Offline-only mode</span><span class="s">Show just downloaded songs when there is no signal</span></span>' + toggleHTML('offlineOnly', st.get('offlineOnly')) + '</div>' +
      '<div class="setrow"><span class="mid"><span class="t">Wi-Fi-only downloads</span></span>' + toggleHTML('wifiOnlyDownloads', st.get('wifiOnlyDownloads')) + '</div></div>' +
      (App.player.native ? '' : '<div class="lyr-note">In the web app, downloads are not available (iPhone/Safari limit). Downloading works in the Android app.</div>') +
      (songs.length ? listToolsHTML() + songListHTML(songs, songs, {}) : '<div class="empty"><div class="big">⬇</div>No downloads yet.</div>');
  };

  Screens.queue = function () {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var q = App.player.queue, idx = App.player.index;
    // Stream C: tapping a queue row plays from the queue, at that song
    // (the play tap uses App._lastList as the queue).
    App._lastList = q;
    // Stream C: autoplay toggle at the top — keep playing similar songs
    // when Up Next ends. Same switch as the Settings "Auto-Queue" row
    // (applySetting keeps the two keys in sync).
    var h = '<div class="q-head"><div style="flex:1;min-width:0"><div class="q-head-t">Keep playing</div>' +
      '<div class="q-head-s">When Up Next ends, play similar songs</div></div>' +
      toggleHTML('autoplay', App.store.get('autoplay') !== false) + '</div>';
    if (!q.length) return h + '<div class="empty">Nothing queued.<br>Play a song, album or mix.</div>' + queueRecsHTML();
    // v1.24 (Task N): every row has a ✕ that removes it from Up Next
    // (JS queue + native queue, rebuilt without it — see
    // Player.removeFromQueue). Removing the song that is playing starts
    // the next one.
    // Stream C: every row also has a drag handle (⠿ — drag up/down to
    // reorder) and ▲▼ move buttons. Swipe left on a row also removes
    // it; swipe right moves it to the top (see bindQueue).
    return h + '<div style="display:flex;gap:10px;margin-bottom:12px"><button class="btn ghost" style="flex:1" data-action="share-queue">↗ Share queue</button></div>' +
      '<div class="vlist">' + q.map(function (s, i) {
      return '<div class="qrow" data-qidx="' + i + '"' + (i === idx ? ' style="background:var(--card);border-radius:12px"' : '') + '>' +
        '<span class="q-drag" data-drag="' + i + '" aria-label="Drag to reorder">⠿</span>' +
        '<div style="flex:1;min-width:0">' + songRow(s, q, { index: i + 1 }) + '</div>' +
        '<span class="q-mv"><button class="q-ud" data-action="move-in-queue" data-idx="' + i + '" data-dir="-1" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button class="q-ud" data-action="move-in-queue" data-idx="' + i + '" data-dir="1" aria-label="Move down"' + (i === q.length - 1 ? ' disabled' : '') + '>▼</button></span>' +
        '<button class="q-x" data-action="remove-from-queue" data-idx="' + i + '" aria-label="Remove from queue">✕</button></div>';
    }).join('') + '</div>' + queueRecsHTML();
  };

  // Stream C: "Recommended for you" under the queue — songs similar to
  // the one playing now (same singer / genre / taste), with a one-tap
  // ＋ Add per song. Respects the women's-voices filter and Acapella
  // Only (Player.similarSongs filters through catalog.visibleSongs).
  function queueRecsHTML() {
    var cur = App.player.current || App.player.queue[App.player.index] || App.player.queue[0];
    if (!cur) return '';
    var recs = App.player.similarSongs(cur, 8);
    if (!recs.length) return '';
    return '<div class="group"><h3>Recommended for you</h3>' +
      '<div class="q-recs">' + recs.map(function (s) {
        return '<div class="q-rec"><img loading="lazy" src="' + esc(thumb(s)) + '" alt="">' +
          '<span class="mid"><span class="t">' + esc(s.title) + '</span>' +
          '<span class="s">' + esc(s.artist) + (s.album ? ' • ' + esc(s.album) : '') + '</span></span>' +
          '<button class="btn-outline q-add" data-action="queue-add-rec" data-song="' + esc(s.videoId) + '">＋ Add</button></div>';
      }).join('') + '</div></div>';
  }

  // Stream C: drag-to-reorder + swipe on Up Next rows. Bound after every
  // queue render (afterRender). Drag: press the ⠿ handle and drag up /
  // down (touch, or mouse on desktop/PC); the row follows the finger and
  // drops at the nearest position. Swipe: swipe a row left to remove it,
  // right to move it to the top (60px threshold, mostly horizontal).
  // A swipe suppresses the tap that follows it, so a swipe never also
  // plays the song.
  // Stream C: the swipe click-guard (below) is bound to document once —
  // App.render() destroys the queue list, so a list-level listener
  // would be gone by the time the post-swipe click lands.
  var queueSwipeGuardBound = false;
  function bindQueue() {
    var list = document.querySelector('#screen .vlist');
    if (!list || list.dataset.qbound) return;
    list.dataset.qbound = '1';
    var startX = 0, startY = 0, startIdx = -1, mode = null, rowEl = null, rowH = 0, lastDX = 0, lastDY = 0;
    function rowOf(t) { return t ? t.closest('.qrow') : null; }
    function begin(e, x, y) {
      var t = e.target;
      rowEl = rowOf(t);
      if (!rowEl) { mode = null; return; }
      if (t.closest('.q-drag')) mode = 'drag';
      else if (t.closest('.q-x') || t.closest('.q-ud')) mode = null;
      else mode = 'swipe';
      if (!mode) { rowEl = null; return; }
      startX = x; startY = y; lastDX = 0; lastDY = 0;
      startIdx = parseInt(rowEl.dataset.qidx, 10);
      rowH = rowEl.offsetHeight || 64;
    }
    function move(x, y) {
      if (!mode || !rowEl) return;
      lastDX = x - startX; lastDY = y - startY;
      if (mode === 'drag') {
        rowEl.style.transform = 'translateY(' + lastDY + 'px)';
        rowEl.style.zIndex = '5';
        rowEl.classList.add('dragging');
      } else if (mode === 'swipe' && Math.abs(lastDX) > 10 && Math.abs(lastDX) > Math.abs(lastDY)) {
        rowEl.style.transform = 'translateX(' + lastDX + 'px)';
      }
    }
    function end() {
      if (!mode || !rowEl) return;
      var el = rowEl, from = startIdx, dx = lastDX, dy = lastDY, m = mode;
      rowEl.style.transform = ''; rowEl.style.zIndex = ''; rowEl.classList.remove('dragging');
      rowEl = null; mode = null;
      if (isNaN(from)) return;
      if (m === 'drag') {
        if (Math.abs(dy) < rowH * 0.5) return;
        var to = Math.max(0, Math.min(App.player.queue.length - 1, from + Math.round(dy / rowH)));
        if (to !== from && App.player.moveInQueue(from, to)) App.render();
      } else if (m === 'swipe') {
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          App._queueSwipeAt = Date.now();
          if (dx < 0) {
            if (App.player.removeFromQueue(from)) { toast('Removed from Up Next'); App.render(); }
          } else if (from !== 0) {
            if (App.player.moveInQueue(from, 0)) { toast('Moved to the top'); App.render(); }
          }
        }
      }
    }
    list.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches.length) return;
      begin(e, e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    list.addEventListener('touchmove', function (e) {
      if (!mode || !e.touches || !e.touches.length) return;
      // The drag handle owns the gesture: stop the page scrolling while
      // a row is dragged. Swipes keep scrolling (only the row moves).
      if (mode === 'drag') e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: false });
    list.addEventListener('touchend', end);
    list.addEventListener('touchcancel', function () { if (rowEl) { rowEl.style.transform = ''; rowEl.style.zIndex = ''; rowEl.classList.remove('dragging'); } rowEl = null; mode = null; });
    // Mouse drag on the handle (desktop / PC app) — same drop math.
    list.addEventListener('mousedown', function (e) {
      if (!e.target.closest || !e.target.closest('.q-drag')) return;
      e.preventDefault();
      begin(e, e.clientX, e.clientY);
      if (!mode) return;
      function mm(ev) { move(ev.clientX, ev.clientY); }
      function mu() {
        window.removeEventListener('mousemove', mm);
        window.removeEventListener('mouseup', mu);
        end();
      }
      window.addEventListener('mousemove', mm);
      window.addEventListener('mouseup', mu);
    });
    // A swipe is followed by a click on the row — swallow it so the
    // swiped song does not also start playing. The guard lives on
    // document (bound once): App.render() destroys the list, so a
    // list-level listener would be gone by the time the click lands —
    // and the click would hit the NEW row under the finger and play it.
    if (!queueSwipeGuardBound) {
      queueSwipeGuardBound = true;
      document.addEventListener('click', function (e) {
        if (App._queueSwipeAt && Date.now() - App._queueSwipeAt < 500 && e.target && e.target.closest && e.target.closest('#screen')) {
          e.stopPropagation(); e.preventDefault();
        }
      }, true);
    }
  }

  // Stream F (22): a shared song link — #/song/<videoId> opens the web
  // app on this song and starts it playing (or shows it with a Play
  // button when autoplay is blocked — the browser needs a tap). The
  // route needs no dispatch change: App.render looks up
  // Screens[p.route], so 'song' resolves here.
  Screens.song = function (arg) {
    var id = arg[0] || '';
    var song = id ? App.catalog.songById(id) : null;
    if (!song) return '<div class="empty"><div class="big">♪</div>This song isn’t in the catalog.<br><br><button class="btn" data-nav="home">Back to Home</button></div>';
    App._lastList = [song];
    return '<div class="detail-hero">' +
      '<img src="' + esc(thumb(song)) + '" alt="">' +
      '<div style="min-width:0;flex:1"><h2>' + esc(song.title) + '</h2><p>' + esc(song.artist) + (song.album ? ' • ' + esc(song.album) : '') + '</p>' +
      '<div class="hero-btns"><button class="btn-gold" data-play="' + esc(song.videoId) + '">▶ Play</button>' +
      '<button class="btn-outline" data-action="share" data-song="' + esc(song.videoId) + '">↗ Share</button></div></div></div>' +
      '<button class="setrow" data-action="share-card" data-song="' + esc(song.videoId) + '"><span class="mid"><span class="t">▦ Share as card</span></span></button>' +
      '<button class="setrow" data-action="fav" data-song="' + esc(song.videoId) + '"><span class="mid"><span class="t">' + heartSvg(App.store.isFav(song.videoId), 18) + ' ' + (App.store.isFav(song.videoId) ? 'Remove from Favorites' : 'Add to Favorites') + '</span></span></button>' +
      '<div class="lyr-note">Shared from Jewish Music — open this link any time to play the song.</div>';
  };

  // Stream F (25) + Stream B (6), reconciled: a shared queue —
  // #/shared/<id1,id2,…> opens as a list of those songs. No live
  // co-editing — just a shared list that opens. A shared list still
  // respects your filters: women's voices, hidden songs/artists and
  // Acapella Only hide songs here too, and the screen says how many.
  // (Single definition — the Stream B duplicate above was removed.)
  Screens.shared = function (arg) {
    var ids = (arg[0] || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!ids.length) return '<div class="empty"><div class="big">♪</div>This shared link has no songs in it.<br><br><button class="btn" data-nav="home">Back to Home</button></div>';
    var vf = App.store.get('voiceFilter'), hid = App.store.get('hiddenSongs') || {}, hidA = App.store.get('hiddenArtists') || {};
    var seen = {}, songs = [], hidden = 0, missing = 0;
    ids.forEach(function (id) {
      if (seen[id]) return; seen[id] = 1;
      var s = App.catalog.songById(id);
      if (!s) { missing++; return; }
      if (vf === 'hide-women' && (s.sex === 'f' || s.sex === 'mixed')) { hidden++; return; }
      if (hid[s.videoId]) { hidden++; return; }
      if (hidA[String(s.artist || '').toLowerCase()]) { hidden++; return; }
      if (!App.catalog._passesAcapella(s)) { hidden++; return; }
      songs.push(s);
    });
    if (!songs.length) return '<div class="empty"><div class="big">♪</div>Nothing to show — those songs aren\'t in the catalog' + (hidden ? ' or are hidden by your filters' : '') + '.<br><br><button class="btn" data-nav="home">Back to Home</button></div>';
    App._lastList = songs;
    var h = '<h2 style="font-size:22px;margin:6px 0 4px">Shared playlist</h2>' +
      '<div style="color:var(--muted);margin-bottom:12px">' + songs.length + ' songs shared with you</div>';
    if (hidden) h += '<div class="lyr-note">' + hidden + ' song' + (hidden === 1 ? '' : 's') + ' hidden by your filters.</div>';
    if (missing) h += '<div class="lyr-note">' + missing + ' song' + (missing === 1 ? '' : 's') + ' in this link are no longer in the catalog.</div>';
    h += '<button class="btn block" style="margin-bottom:10px" data-action="play-all">▶ Play shared playlist</button>' +
      '<div style="display:flex;justify-content:flex-end;margin-bottom:10px">' + layoutToggleBtn() + '</div>' +
      songListHTML(songs, songs, { showFav: true });
    return h;
  };

  Screens.activity = function () {
    var st = App.store, c = App.catalog;
    var hist = st.get('history').slice(0, 40);
    var h = '<div class="lyr-note"><b>What the Activity tab does:</b> it shows what you played and what the Admin did — sign-ins, new accounts, lock changes, songs added or hidden, lyrics edits, and banner updates. The Admin sees everyone’s activity; you see your own.</div>';
    h += '<div class="group"><h3>Your listening</h3>';
    if (!hist.length) h += '<div class="empty">Nothing played yet.</div>';
    h += hist.map(function (hh) {
      var s = c.songById(hh.videoId); if (!s) return '';
      var excl = (st.get('excludedFromTaste') || {})[hh.videoId];
      return '<div class="logrow"><b>' + esc(s.title) + '</b> — ' + esc(s.artist) + '<div class="lt">' + new Date(hh.at).toLocaleString() + (hh.finished ? ' • finished' : '') + (excl ? ' • out of your taste' : '') + '</div>' +
        '<button class="btn-outline" style="margin-top:6px;padding:5px 10px;font-size:12px" data-action="' + (excl ? 'restore-taste' : 'remove-from-taste') + '" data-song="' + esc(hh.videoId) + '">' + (excl ? '↩ Put back in your taste' : '✕ Remove from taste') + '</button></div>';
    }).join('') + '</div>';
    if (st.get('user') && st.get('user').isAdmin) {
      h += '<div class="group"><h3>Admin activity</h3><div class="empty">Open the Admin Panel → Activity log for the full log with filters and search by username.</div></div>';
    }
    return h;
  };

  /* ---------- Stream G: stats / taste ----------
     listenStats(hist): totals + top songs/artists/genres/albums, minutes
     listened (from the catalog duration of each played song), longest
     streak and most-played day. Listens the user took out of their taste
     (excludedFromTaste) NEVER count here or in mixes. A play whose song
     has no length in the catalog is counted as a play but skipped for
     minutes (missingDur says how many). */
  function listenStats(hist) {
    var c = App.catalog, st = App.store;
    var excl = st.get('excludedFromTaste') || {};
    var counts = {}, aCounts = {}, gCounts = {}, alCounts = {}, dayCounts = {};
    var secs = 0, missingDur = 0, total = 0;
    (hist || []).forEach(function (h) {
      if (!h || !h.videoId || excl[h.videoId]) return;
      var s = c.songById(h.videoId); if (!s) return;
      total++;
      counts[h.videoId] = (counts[h.videoId] || 0) + 1;
      aCounts[s.artistId] = (aCounts[s.artistId] || 0) + 1;
      var g = (c.byId[s.artistId] || {}).g || 'Other';
      gCounts[g] = (gCounts[g] || 0) + 1;
      if (s.album) alCounts[s.album + '::' + s.artistId] = (alCounts[s.album + '::' + s.artistId] || 0) + 1;
      if (s.duration) secs += s.duration; else missingDur++;
      var day = new Date(h.at || 0);
      var dk = day.getFullYear() + '-' + (day.getMonth() + 1) + '-' + day.getDate();
      dayCounts[dk] = (dayCounts[dk] || 0) + 1;
    });
    function top(map, n) {
      return Object.keys(map).sort(function (a, b) { return map[b] - map[a]; }).slice(0, n || 5)
        .map(function (k) { return { key: k, n: map[k] }; });
    }
    var days = Object.keys(dayCounts).sort();
    var best = 0, run = 0, prev = null;
    days.forEach(function (dk) {
      var d = new Date(dk + 'T12:00:00');
      if (prev && (d - prev) === 86400000) run++; else run = 1;
      if (run > best) best = run;
      prev = d;
    });
    var topDay = top(dayCounts, 1)[0] || null;
    return { total: total, secs: secs, missingDur: missingDur,
      minutes: Math.round(secs / 60), hours: Math.round(secs / 3600 * 10) / 10,
      topSongs: top(counts), topArtists: top(aCounts), topGenres: top(gCounts),
      topAlbums: top(alCounts), streak: best, topDay: topDay, days: days.length };
  }
  function fmtMins(mins) {
    if (mins < 60) return mins + ' min';
    return Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm';
  }
  function statRows(title, items, renderItem) {
    if (!items.length) return '';
    return '<div class="group"><h3>' + esc(title) + '</h3>' + items.map(function (it, i) {
      return '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">' + (i + 1) + '. ' + renderItem(it) + '</span><span class="s">' + it.n + (it.n === 1 ? ' play' : ' plays') + '</span></span></div>';
    }).join('') + '</div>';
  }

  Screens.year = function () {
    var st = App.store, c = App.catalog;
    var yr = new Date().getFullYear();
    var start = new Date(yr, 0, 1).getTime(), end = new Date(yr + 1, 0, 1).getTime();
    var hist = (st.get('history') || []).filter(function (h) { return h && h.at >= start && h.at < end; });
    var s = listenStats(hist);
    var h = '<div class="detail-hero"><div style="flex:1;min-width:0">' +
      '<h2>Your ' + yr + ' in music</h2><p>Your year in Jewish Music — top songs, singers and moments.</p>' +
      '<div class="hero-btns"><button class="btn-gold" data-action="share-year">↗ Share my year</button>' +
      '<button class="btn-outline" data-nav="stats">All-time stats</button></div></div></div>';
    if (!s.total) {
      h += '<div class="empty"><div class="big">📅</div>Nothing played in ' + yr + ' yet.<br>Play some songs and your year will build up here.</div>';
      return h;
    }
    h += '<div class="statgrid">' +
      '<div class="stat"><span class="n">' + s.total + '</span><span class="l" style="display:block">Songs played</span></div>' +
      '<div class="stat"><span class="n">' + fmtMins(s.minutes) + '</span><span class="l" style="display:block">Minutes listened</span></div>' +
      '<div class="stat"><span class="n">' + s.days + '</span><span class="l" style="display:block">Days with music</span></div>' +
      '<div class="stat"><span class="n">' + s.streak + (s.streak === 1 ? ' day' : ' days') + '</span><span class="l" style="display:block">Longest streak</span></div></div>';
    if (s.topDay) {
      var td = new Date(s.topDay.key + 'T12:00:00');
      h += '<div class="group"><h3>Milestones</h3>' +
        '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">Most-played day</span><span class="s">' + td.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) + ' — ' + s.topDay.n + ' songs</span></span></div>' +
        '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">Longest streak</span><span class="s">' + s.streak + (s.streak === 1 ? ' day in a row' : ' days in a row') + ' with music</span></span></div></div>';
    }
    h += statRows('Top songs of ' + yr, s.topSongs, function (it) {
      var sg = c.songById(it.key); return sg ? esc(sg.title) + ' — ' + esc(sg.artist) : esc(it.key);
    });
    h += statRows('Top singers of ' + yr, s.topArtists, function (it) {
      var a = c.byId[it.key]; return a ? esc(a.n) : esc(it.key);
    });
    h += statRows('Top genres of ' + yr, s.topGenres, function (it) { return esc(it.key); });
    if (s.missingDur) h += '<div class="lyr-note">' + s.missingDur + ' play' + (s.missingDur === 1 ? '' : 's') + ' had no length listed in the catalog, so they are not in the minutes total.</div>';
    return h;
  };

  Screens.stats = function () {
    var st = App.store, c = App.catalog;
    var s = listenStats(st.get('history') || []);
    var h = '<div class="detail-hero"><div style="flex:1;min-width:0">' +
      '<h2>All-time stats</h2><p>Everything you have played, all time.</p>' +
      '<div class="hero-btns"><button class="btn-gold" data-nav="year">Your Year</button>' +
      '<button class="btn-outline" data-nav="taste">Your Taste</button></div></div></div>';
    if (!s.total) {
      h += '<div class="empty"><div class="big">📊</div>No plays yet.<br>Play some songs and your all-time stats will show up here.</div>';
      return h;
    }
    h += '<div class="statgrid">' +
      '<div class="stat"><span class="n">' + s.total.toLocaleString() + '</span><span class="l" style="display:block">Songs played</span></div>' +
      '<div class="stat"><span class="n">' + fmtMins(s.minutes) + '</span><span class="l" style="display:block">Time listened</span></div>' +
      '<div class="stat"><span class="n">' + s.days + '</span><span class="l" style="display:block">Days with music</span></div>' +
      '<div class="stat"><span class="n">' + s.streak + (s.streak === 1 ? ' day' : ' days') + '</span><span class="l" style="display:block">Longest streak</span></div></div>';
    h += statRows('Most-played songs', s.topSongs, function (it) {
      var sg = c.songById(it.key); return sg ? esc(sg.title) + ' — ' + esc(sg.artist) : esc(it.key);
    });
    h += statRows('Most-played singers', s.topArtists, function (it) {
      var a = c.byId[it.key]; return a ? esc(a.n) : esc(it.key);
    });
    h += statRows('Most-played genres', s.topGenres, function (it) { return esc(it.key); });
    h += statRows('Most-played albums', s.topAlbums, function (it) {
      var parts = it.key.split('::'); var a = c.byId[parts[1]];
      return esc(parts[0]) + (a ? ' — ' + esc(a.n) : '');
    });
    if (s.missingDur) h += '<div class="lyr-note">' + s.missingDur + ' play' + (s.missingDur === 1 ? '' : 's') + ' had no length listed in the catalog, so they are not in the time total.</div>';
    return h;
  };

  Screens.taste = function () {
    var st = App.store, c = App.catalog;
    var s = listenStats(st.get('history') || []);
    var ratings = st.get('songRatings') || {}; // Stream D owns songRatings — read only
    var bans = st.get('tasteBans') || {};
    var excl = st.get('excludedFromTaste') || {};
    var ups = [], downs = [];
    Object.keys(ratings).forEach(function (id) {
      var sg = c.songById(id); if (!sg) return;
      if (ratings[id] === 'up') ups.push(sg);
      else if (ratings[id] === 'down') downs.push(sg);
    });
    var banKeys = Object.keys(bans);
    var h = '<div class="detail-hero"><div style="flex:1;min-width:0">' +
      '<h2>Your Taste</h2><p>How the app reads your taste — and what to change. Mixes update right away.</p>' +
      '<div class="hero-btns"><button class="btn-gold" data-nav="stats">All-time stats</button>' +
      '<button class="btn-outline" data-nav="year">Your Year</button></div></div></div>';
    if (!s.total && !ups.length && !downs.length && !banKeys.length) {
      h += '<div class="empty"><div class="big">♥</div>No taste to show yet.<br>Play some songs, or tap 👍 / 👎 on a song, and this page will fill in.</div>';
    }
    h += statRows('Your top singers', s.topArtists, function (it) {
      var a = c.byId[it.key];
      return (a ? esc(a.n) : esc(it.key)) +
        ' <button class="btn-outline" style="margin-left:8px;padding:3px 9px;font-size:12px" data-action="taste-ban" data-kind="artist" data-id="' + esc(it.key) + '">Ban</button>';
    });
    h += statRows('Your top genres', s.topGenres, function (it) { return esc(it.key); });
    h += statRows('Your top songs', s.topSongs, function (it) {
      var sg = c.songById(it.key);
      return (sg ? esc(sg.title) + ' — ' + esc(sg.artist) : esc(it.key)) +
        ' <button class="btn-outline" style="margin-left:8px;padding:3px 9px;font-size:12px" data-action="taste-ban" data-kind="song" data-id="' + esc(it.key) + '">Ban</button>';
    });
    if (ups.length || downs.length) {
      h += '<div class="group"><h3>Your likes &amp; dislikes</h3>';
      if (ups.length) h += '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">👍 Liked (' + ups.length + ')</span><span class="s">' + ups.slice(0, 5).map(function (sg) { return esc(sg.title); }).join(', ') + (ups.length > 5 ? '…' : '') + '</span></span></div>';
      if (downs.length) h += '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">👎 Not for you (' + downs.length + ')</span><span class="s">' + downs.slice(0, 5).map(function (sg) { return esc(sg.title); }).join(', ') + (downs.length > 5 ? '…' : '') + ' — kept out of mixes</span></span></div>';
      h += '</div>';
    }
    // Banned items, with Unban; plus a way to ban a singer by name.
    h += '<div class="group"><h3>Banned from your mixes</h3>';
    if (!banKeys.length) h += '<div class="empty">Nothing banned. Banned singers and songs never show up in mixes.</div>';
    banKeys.forEach(function (k) {
      var a = c.byId[k], sg = a ? null : c.songById(k);
      var label = a ? esc(a.n) + ' (singer)' : (sg ? esc(sg.title) + ' — ' + esc(sg.artist) : esc(k));
      h += '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">🚫 ' + label + '</span></span>' +
        '<button class="btn-outline" data-action="taste-unban" data-id="' + esc(k) + '">Unban</button></div>';
    });
    h += '<div class="setting-row" style="border-top:1px solid rgba(255,255,255,.05)">' +
      '<input id="taste-ban-input" class="txt" style="flex:1" placeholder="Ban a singer by name…">' +
      '<button class="btn-outline" data-action="taste-ban-name">Ban</button></div>';
    if (banKeys.length) h += '<button class="btn ghost block" data-action="taste-clear-bans" style="margin-top:10px">Clear all bans</button>';
    h += '</div>';
    var exclIds = Object.keys(excl);
    if (exclIds.length) {
      h += '<div class="group"><h3>Taken out of your taste</h3>';
      exclIds.forEach(function (id) {
        var sg = c.songById(id);
        h += '<div class="setrow" style="cursor:default"><span class="mid"><span class="t">' + (sg ? esc(sg.title) + ' — ' + esc(sg.artist) : esc(id)) + '</span><span class="s">One listen — does not count in mixes or stats</span></span>' +
          '<button class="btn-outline" data-action="restore-taste" data-song="' + esc(id) + '">Put back</button></div>';
      });
      h += '</div>';
    }
    return h;
  };

  function toggleHTML(key, on, disabled) {
    return '<label class="tgl"><input type="checkbox" data-setting="' + esc(key) + '"' + (on ? ' checked' : '') + (disabled ? ' disabled' : '') + '><span class="tr"></span><span class="kn"></span></label>';
  }
  App.toggleHTML = toggleHTML;

  /* ---------- now playing / lyrics ---------- */
  Screens.nowplaying = function () {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var p = App.player, song = p.current;
    if (!song) return '<div class="empty"><div class="big">♪</div>Nothing playing.<br>Pick a song from Home, Search, or your Library.</div>';
    return '<div id="np-root">' + nowPlayingHTML() + '</div>';
  };

  // jm-v205: a song has a real video only if its videoId is in the
  // real-videos list (verified YouTube Music Videos + non-Topic uploader).
  function hasRealVideo(song) {
    return !!(song && App.catalog && App.catalog.realVideos && App.catalog.realVideos.has(song.videoId));
  }

  function nowPlayingHTML() {
    var p = App.player, song = p.current;
    var isVideo = p.mode === 'video';
    var fav = App.store.isFav(song.videoId);
    var st = App.store;
    var html = '<div class="np-box' + (isVideo ? ' video-active' + (p.native ? '' : ' web-video') : '') + '" id="np-box">' +
      (isVideo
        ? '<div class="ytwrap" id="np-ytwrap"></div>' +
          // jm-v247: our own cover over the YouTube iframe whenever it is
          // not actually playing — current song artwork + our play button,
          // so no YouTube thumbnail / red play button / branding shows.
          // Hidden the moment playback starts (updateProgressUI).
          '<div class="np-cover' + (p.playing ? ' hide' : '') + '" id="np-cover"><img class="art" src="' + esc(thumbBig(song)) + '" onerror="this.onerror=null;this.src=\'' + esc(thumb(song)) + '\'" alt=""><button class="np-cover-play" id="np-cover-play" aria-label="Play">▶</button></div>'
        : '<img class="art" src="' + esc(thumbBig(song)) + '" onerror="this.onerror=null;this.src=\'' + esc(thumb(song)) + '\'" alt="">') +
      // v1.24: tap zone over the art/video (the YouTube iframe swallows
      // taps, so this layer catches them): tap toggles the controls,
      // double-tap left/right skips ∓10s. Nothing sits on the artwork —
      // the skip only flashes briefly on a double-tap, like YouTube Music.
      '<div class="np-tapzone" id="np-tapzone"></div>' +
      '<div class="np-dtap" id="np-dtap"></div>' +
      // Block Videos means audio only: no Audio/Video switch while
      // listening, so the Video button can't be reached at all.
      // jm-v205: the Video button only appears when this song actually
      // has a real video — otherwise only the Audio button shows, so
      // the toggle can't offer a video that doesn't exist.
      (st.get('blockVideos') ? '' :
      '<div class="avtoggle"><button class="' + (!isVideo ? 'on' : '') + '" data-action="toggle-mode">♪ Audio</button>' +
      (hasRealVideo(song) ? '<button class="' + (isVideo ? 'on' : '') + '" data-action="toggle-mode">▣ Video</button>' : '') + '</div>') +
      '<button class="qbadge" data-action="show-quality">⚙ ' + esc((p.store.get('videoQuality') || 'auto')) + '</button>' +
      '<button class="fsbtn" data-action="fullscreen" aria-label="Full screen">⛶</button></div>' +
      '<div class="np-title"><div class="tt"><h2 title="' + esc(song.title) + '">' + esc(song.title) + (App.store.get('privateSession') ? ' <span class="pill" style="border:1px solid var(--accent);color:var(--accent)">🔒 Private</span>' : '') + '</h2><div class="ar" title="' + esc(song.artist + (song.album ? ' - ' + song.album : '')) + '">' + esc(song.artist) + (song.album ? ' • ' + esc(song.album) : '') + '</div></div>' +
      '<button class="roundbtn" data-fav="' + esc(song.videoId) + '" style="color:' + (fav ? 'var(--pink)' : 'var(--accent-text)') + '">' + heartSvg(fav, 22) + '</button></div>' +
      '<div class="prog"><input type="range" id="np-seek" min="0" max="' + Math.max(1, Math.round(p.duration || song.duration || 0)) + '" value="' + Math.round(p.position || 0) + '" step="1">' +
      '<div class="times"><span id="np-pos">' + fmtDur(p.position) + '</span><span id="np-dur">' + fmtDur(p.duration || song.duration) + '</span></div></div>' +
      '<div class="controls">' +
      '<button class="ctl-ico" data-action="toggle-shuffle" title="Shuffle" class="' + (p.shuffle ? 'on' : '') + '">' + shuffleSvg(24) + '</button>' +
      '<button class="prevnext" data-action="prev">⏮</button>' +
      '<button class="playbig" data-action="toggle-play">' + (p.playing ? '❚❚ Pause' : '▶ Play') + '</button>' +
      '<button class="prevnext" data-action="next">⏭</button>' +
      '<button class="ctl-ico" data-action="toggle-repeat" title="Repeat" class="' + (p.repeat !== 'off' ? 'on' : '') + '">' + repeatSvg(24) + (p.repeat === 'one' ? '<span class="rep1">1</span>' : '') + '</button></div>' +
      // jm-v215: bottom tools row, labeled like his screenshot — Sleep,
      // Queue, Lyrics, speed, thumbs up/down, More. Thumbs stay visible
      // (not in the More menu, his call); everything else lives in More.
      '<div class="np-tools">' +
      '<button data-action="sleep-menu" title="Sleep timer"><span class="npi">' + sleepSvg(22) + '</span><span class="npl">Sleep</span>' + (st.get('sleepTimer') ? '<span class="npdot"></span>' : '') + '</button>' +
      '<button data-action="open-queue" title="Up next"><span class="npi">' + queueSvg(22) + '</span><span class="npl">Queue</span></button>' +
      '<button data-action="open-lyrics" title="Lyrics"><span class="npi">' + lyricsSvg(22) + '</span><span class="npl">Lyrics</span></button>' +
      castButtonHTML() + pipButtonHTML() +
      '<button data-action="speed-menu" title="Playback speed"><span class="npi">' + speedSvg(22) + '</span><span class="npl">' + (st.get('playbackSpeed') || 1) + '×</span></button>' +
      // Stream D: thumbs up / down train the mixes — like boosts this
      // artist/genre in future mixes, dislike hides the song from them.
      '<button data-action="rate-up" title="Like — more like this in your mixes" class="' + (st.getRating(song.videoId) === 'up' ? 'on' : '') + '"><span class="npi">👍</span><span class="npl">Like</span></button>' +
      '<button data-action="rate-down" title="Dislike — hide from your mixes" class="' + (st.getRating(song.videoId) === 'down' ? 'on' : '') + '"><span class="npi">👎</span><span class="npl">Dislike</span></button>' +
      '<button data-action="np-more" title="More"><span class="npi">' + moreSvg(22) + '</span><span class="npl">More</span></button></div>' +
      '<div id="np-extra"></div>';
    return html;
  }

  // jm-v167: the native video surface sits BEHIND the WebView, so when on
  // Now Playing in video mode the page background must be clear or the
  // video is hidden behind the app's dark background. Everywhere else the
  // normal background stays.
  App._updateVideoBg = function () {
    try {
      // jm-v247: transparent background is ONLY for the native Android
      // video surface behind the WebView. On web/iPhone there is no
      // surface behind, so it made the whole player screen white.
      var on = App.route === 'nowplaying' && App.player && App.player.native && App.player.mode === 'video';
      document.body.classList.toggle('jm-video', !!on);
    } catch (e) {}
  };

  // jm-v247: position the permanent web YouTube player (#yt-holder, a
  // body-level fixed box) exactly over the Now Playing video placeholder.
  // Only CSS changes — the iframe is never moved in the DOM, never
  // destroyed, so playback and the iOS tap-gesture permission survive
  // screen and track changes. Offscreen (audio mode / other screens)
  // it parks at the old hidden spot and audio keeps playing.
  App._syncYtHolder = function () {
    try {
      var holder = document.getElementById('yt-holder');
      if (!holder) return;
      if (App.player && App.player.native) { holder.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:180px;overflow:hidden;pointer-events:none'; return; }
      // jm-v249: during a YouTube ad the player surfaces over the
      // artwork even in audio mode, so Skip Ad is tappable.
      var wrap = document.getElementById('np-ytwrap') || document.getElementById('np-box');
      if (App.route === 'nowplaying' && App.player && (App.player.mode === 'video' || App.player.adShowing) && wrap) {
        var r = wrap.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          // jm-v250: stream engine = our own <video>, taps belong to
          // our tap zone; embed fallback = taps must reach YouTube.
          var isEmbed = holder.dataset && holder.dataset.engine === 'embed';
          document.body.classList.toggle('jm-embed', !!isEmbed);
          holder.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;overflow:hidden;pointer-events:' + (isEmbed ? 'auto' : 'none') + ';z-index:1;border-radius:20px;background:#000';
          var el = document.getElementById('yt-player');
          if (el) { el.style.width = '100%'; el.style.height = '100%'; }
          return;
        }
      }
      holder.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:180px;overflow:hidden;pointer-events:none';
    } catch (e) {}
  };
  if (!App._ytSyncBound) {
    App._ytSyncBound = true;
    window.addEventListener('resize', function () { App._syncYtHolder(); });
    document.addEventListener('scroll', function () { App._syncYtHolder(); }, true);
    document.addEventListener('fullscreenchange', function () { setTimeout(function () { App._syncYtHolder(); }, 50); });
  }

  App.renderNowPlaying = function (full) {
    if (App.route !== 'nowplaying') return;
    if (!App.player) return; // v1.36 (#61): not created until the catalog loads
    var root = $('#np-root');
    if (!root || full) { if (App.route === 'nowplaying') { var m = $('#screen'); if (m && App.player.current) m.innerHTML = Screens.nowplaying(); } }
    // jm-v247: the web player is permanent in #yt-holder — just position
    // it over the video box (or park it offscreen in audio mode).
    if (!App.player.native && App.player._web) {
      try { App.player._web._ensurePlayerIn(); } catch (e) {}
    }
    App._syncYtHolder();
    updateProgressUI();
    App._bindNpBox();
    App._updateVideoBg();
  };

  // v1.24 (Task N): double-tap the artwork/video to skip ±10s (left half
  // back, right half forward), ±10s buttons, and the controls auto-hide
  // after a few seconds in video mode (tap to bring them back). The
  // YouTube iframe swallows taps, so everything listens on the tap zone
  // layered over it — never on the iframe itself. A single click waits
  // 260ms before toggling, so a double-tap does not also toggle.
  App._bindNpBox = function () {
    var box = document.getElementById('np-box');
    if (!box || box.dataset.npbound) return;
    box.dataset.npbound = '1';
    var zone = document.getElementById('np-tapzone');
    if (!zone) return;
    var coverPlay = document.getElementById('np-cover-play');
    if (coverPlay) coverPlay.addEventListener('click', function (e) {
      e.stopPropagation();
      // jm-v247: a real tap — resume inside the gesture so iOS allows it.
      if (App.player && !App.player.playing) App.player.resume();
    });
    var clickTimer = null;
    function pokeControls() {
      box.classList.remove('hide-ctl');
      clearTimeout(App._npCtlTimer);
      // Auto-hide only in video mode — in audio mode the buttons stay.
      if (App.player.mode === 'video') {
        App._npCtlTimer = setTimeout(function () { box.classList.add('hide-ctl'); }, 4000);
      }
    }
    pokeControls();
    zone.addEventListener('click', function () {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(function () {
        if (box.classList.contains('hide-ctl')) pokeControls();
        else if (App.player.mode === 'video') box.classList.add('hide-ctl');
      }, 260);
    });
    zone.addEventListener('dblclick', function (e) {
      clearTimeout(clickTimer);
      var r = box.getBoundingClientRect();
      var x = (e.clientX || 0) - (r.left || 0);
      var back = x < (r.width || 2) / 2;
      var pos = App.player.position || 0;
      var dur = App.player.duration || 0;
      var dtTarget = Math.max(0, Math.min(dur || Infinity, pos + (back ? -10 : 10)));
      if (!castSeek(dtTarget)) App.player.seekTo(dtTarget);
      // YouTube Music style: flash a "10 seconds" indicator on the side
      // tapped, then fade it away — nothing stays on the artwork.
      var dt = document.getElementById('np-dtap');
      if (dt) {
        dt.className = 'np-dtap show ' + (back ? 'left' : 'right');
        dt.innerHTML = '<span class="arrows">' + (back ? '◀◀' : '▶▶') + '</span><span class="lbl">10 seconds</span>';
        clearTimeout(App._npDtapTimer);
        App._npDtapTimer = setTimeout(function () { dt.classList.remove('show'); }, 1000);
      }
      pokeControls();
    });
  };

  function updateProgressUI() {
    var p = App.player;
    if (!p) return; // v1.36 (#61): called from player events / render before the player exists
    var seek = $('#np-seek');
    // jm-v220: the duration showed 0:00 / 0:00 for 10-15 seconds while
    // the stream resolved (the player reports no duration until the
    // stream loads). The catalog already knows the length, so show that
    // until the player reports the real one.
    var catDur = (p.current && p.current.duration) || 0;
    var showDur = p.duration || catDur;
    if (seek) {
      var dur = Math.max(1, Math.round(showDur || 0));
      seek.max = dur;
      if (document.activeElement !== seek) seek.value = Math.round(p.position || 0);
      seek.style.setProperty('--fill', ((p.position / dur) * 100) + '%');
    }
    var pos = $('#np-pos'); if (pos) pos.textContent = fmtDur(p.position);
    var durEl = $('#np-dur'); if (durEl) durEl.textContent = fmtDur(showDur);
    // v1.24: the sleep countdown lives ON the sleep button — the minutes
    // left for a minute timer, or "song" for End of current song.
    var scd = $('#sleep-cd');
    if (scd) {
      var rem = p.sleepRemainingSec ? p.sleepRemainingSec() : 0;
      scd.textContent = rem === -1 ? 'song' : (rem > 0 ? fmtDur(rem) : '');
    }
    // v1.19: the Play/Pause button text lives here now — 'state' events no
    // longer rebuild the whole Now Playing screen (that destroyed the web
    // YouTube iframe), so the button must stay correct on progress updates.
    var pb = document.querySelector('#np-root .playbig');
    if (pb) pb.textContent = p.playing ? '❚❚ Pause' : '▶ Play';
    // jm-v247: cover (our artwork + play button) shows whenever the web
    // video is not actually playing, hiding all YouTube UI; it lifts
    // the moment playback starts.
    var cover = document.getElementById('np-cover');
    if (cover) cover.classList.toggle('hide', !!p.playing);
    var npBox = document.getElementById('np-box');
    if (npBox) npBox.classList.toggle('ad-showing', !!p.adShowing);
    App._syncYtHolder();
    // Mini-player ring + lyrics highlight follow playback.
    App.updateMiniPlayer();
    if (App.route === 'lyrics') App.highlightLyrics(p.position || 0);
  }

  Screens.lyrics = function () {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var song = App.player.current;
    if (!song) return '<div class="empty">Play a song first, then open its lyrics here.</div>';
    return '<div style="display:flex;gap:12px;align-items:center;margin:4px 0 12px"><img src="' + esc(thumb(song)) + '" style="width:52px;height:52px;border-radius:10px;object-fit:cover"><div style="min-width:0"><b>' + esc(song.title) + '</b><div style="color:var(--muted);font-size:13px">' + esc(song.artist) + '</div></div></div>' +
      // Stream E: translate the lyrics to English (free, no-key endpoint;
      // shows a plain message when it cannot reach one — never invented).
      '<div style="display:flex;gap:8px;margin:0 0 12px"><button class="btn-outline" id="lyr-translate-btn" data-action="translate-lyrics" style="flex:1">🌐 Translate to English</button></div>' +
      '<div id="lyrics-body"><div class="empty">Loading lyrics…</div></div>';
  };

  // v1.24 (Task N): per-line RTL — a line with Hebrew characters is
  // right-aligned (dir=rtl), an English line left-aligned (dir=ltr).
  function lyrDir(text) { return /[\u0590-\u05FF\uFB1D-\uFB4F]/.test(text || '') ? 'rtl' : 'ltr'; }
  function lyrDirAttr(text) {
    var d = lyrDir(text);
    return 'dir="' + d + '" style="text-align:' + (d === 'rtl' ? 'right' : 'left') + '"';
  }

  App.renderLyrics = function () {
    if (!App.player) return; // v1.36 (#61): called from afterRender before the player exists
    var song = App.player.current;
    if (!song) return;
    var body = $('#lyrics-body');
    if (!body) return;
    // v1.24: remember when the user scrolls the lyrics by hand (wheel /
    // touch only, not programmatic scrolls), so the plain-lyrics
    // auto-scroll does not fight them for 5 seconds afterwards.
    var main = $('#screen');
    if (main && !main._lyrScrollBound) {
      main._lyrScrollBound = true;
      ['wheel', 'touchmove'].forEach(function (evn) {
        main.addEventListener(evn, function () { App._lyricsUserScroll = Date.now(); }, { passive: true });
      });
    }
    var cached = App.lyricsCache[song.videoId];
    function show(lyr) {
      App._lyrics = lyr;
      if (lyr.kind === 'synced') {
        body.innerHTML = '<div class="lyr-note">♪ Tap any line to jump to it — the line being sung lights up in pink.</div>' +
          lyr.lines.map(function (l, i) {
            return '<div class="lyr-line" data-line="' + i + '" data-action="lyric-seek" data-t="' + l.t + '" ' + lyrDirAttr(l.text) + '>' + esc(l.text) + '</div>';
          }).join('') +
          (lyr.words.length ? '' : '<div class="lyr-note" style="margin-top:10px">Synced lines from lrclib.net — word-by-word timing was not available for this song, so lines light up instead.</div>');
        // Word spans when word timing exists.
        if (lyr.words.length) {
          // Rebuild lines from words grouped by line time.
          var html = '<div class="lyr-note">♪ Tap any line to jump to it — the word being sung lights up in pink.</div>';
          lyr.lines.forEach(function (l, i) {
            var ws = lyr.words.filter(function (w) { return w.t >= l.t && (i + 1 >= lyr.lines.length || w.t < lyr.lines[i + 1].t); });
            html += '<div class="lyr-line" data-line="' + i + '" data-action="lyric-seek" data-t="' + l.t + '" ' + lyrDirAttr(l.text) + '">' + ws.map(function (w, j) {
              return '<span class="w" data-wt="' + w.t + '">' + esc(w.text) + '</span>';
            }).join(' ') + '</div>';
          });
          body.innerHTML = html;
        }
      } else if (lyr.kind === 'plain') {
        // v1.24: plain lyrics render one div per line (not one pre-line
        // block) so each line gets its own RTL direction, and the
        // auto-scroll in highlightLyrics can move through them.
        body.innerHTML = '<div class="lyr-note">Lyrics from the song collection. No synced timing is available for this song, so the words do not light up — the page scrolls along with the song instead.</div>' +
          lyr.text.split('\n').map(function (ln) {
            return '<div class="lyr-plain-line" ' + lyrDirAttr(ln) + '>' + esc(ln) + '</div>';
          }).join('');
      } else {
        body.innerHTML = '<div class="empty"><div class="big">♪</div>No lyrics for this song yet.<br>The Admin can add them from the Admin Panel.</div>' +
          // v1.16: the admin gets a shortcut straight to the lyrics form
          // with this song's video ID filled in. Only in the separate
          // JM Admin app — the regular app has no admin panel.
          (window.JM_ADMIN_APP && App.store.get('user') && App.store.get('user').isAdmin ? '<button class="btn block" data-action="add-lyrics-here" style="margin-top:12px">Add lyrics for this song</button>' : '');
      }
      // Stream E: keep the original lyrics HTML so the Translate toggle
      // can switch back without re-resolving the lyrics.
      App._lyricsOrigHTML = body.innerHTML;
      App._lyricsTranslated = false;
      var tb = document.getElementById('lyr-translate-btn');
      if (tb) tb.textContent = '🌐 Translate to English';
    }
    if (cached) { show(cached); return; }
    window.JMLyrics.resolveLyrics(App.catalog, song).then(function (lyr) {
      App.lyricsCache[song.videoId] = lyr; show(lyr);
    });
  };

  App.highlightLyrics = function (pos) {
    var lyr = App._lyrics;
    if (!lyr) return;
    // v1.24: plain lyrics have no line times, so auto-scroll them in
    // proportion to the playback position instead of highlighting a line.
    // Skipped for 5s after the user scrolls by hand (see renderLyrics).
    if (lyr.kind === 'plain') {
      var dur = App.player.duration || 0;
      if (!dur) return;
      if (Date.now() - (App._lyricsUserScroll || 0) < 5000) return;
      var main = $('#screen');
      if (!main) return;
      var max = main.scrollHeight - main.clientHeight;
      if (max > 0) main.scrollTop = Math.min(1, Math.max(0, pos / dur)) * max;
      return;
    }
    if (lyr.kind !== 'synced') return;
    var act = window.JMLyrics.activeAt(lyr, pos);
    document.querySelectorAll('#lyrics-body .lyr-line').forEach(function (el, i) {
      el.classList.toggle('active', i === act.line);
    });
    if (lyr.words.length) {
      document.querySelectorAll('#lyrics-body .w').forEach(function (el) {
        el.classList.toggle('on', parseFloat(el.dataset.wt) <= pos && parseFloat(el.dataset.wt) > pos - 3);
      });
    }
    var active = document.querySelector('#lyrics-body .lyr-line.active');
    if (active) active.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  /* ---------- settings / EQ / stream sources ---------- */
  function settingRow(key, title, sub) {
    return '<div class="setrow"><span class="mid"><span class="t">' + esc(title) + '</span>' + (sub ? '<span class="s">' + esc(sub) + '</span>' : '') + '</span>' + toggleHTML(key, App.store.get(key)) + '</div>';
  }

  /* ---------- settings (v1.24) ----------
     One grouped page in Tab's WEB app style: sections with gold headers,
     rows with title + subtitle on the left and a switch / button / picker
     on the right. Every row is wired to the real store / player / API —
     no dead switches. This REPLACES the v1.20 drill-in rows (set/<section>);
     the render() redirect above sends stale set/ links here. Nothing from
     the old sections was dropped — see the diff notes per section. */
  Screens.settings = function () {
    var st = App.store, u = st.get('user');
    var al = st.get('adminLocks') || {};
    var theme = st.get('theme') || 'gold';
    function grp(title, inner) {
      return '<div class="settings-group"><div class="settings-group-title">' + esc(title) + '</div>' + inner + '</div>';
    }
    // title/sub are HTML (constants below, or esc()d by the caller).
    function row(title, sub, ctrl) {
      return '<div class="setting-row"><div style="flex:1;min-width:0"><div class="setting-label">' + title + '</div>' +
        (sub ? '<div class="setting-desc">' + sub + '</div>' : '') + '</div>' + (ctrl || '') + '</div>';
    }
    function linkRow(title, sub, nav) {
      return '<button class="setting-row" data-nav="' + esc(nav) + '" style="cursor:pointer"><div style="flex:1;min-width:0;text-align:left"><div class="setting-label">' + esc(title) + '</div>' +
        (sub ? '<div class="setting-desc">' + sub + '</div>' : '') + '</div><span class="chev">' + chevSvg() + '</span></button>';
    }
    function sel(key, opts, cur) {
      return '<select class="sel" data-setting-select="' + esc(key) + '">' + opts.map(function (o) {
        var v = o.value != null ? o.value : o, l = o.label || o;
        return '<option value="' + esc(v) + '"' + (String(cur) === String(v) ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select>';
    }
    function lockBadge() { return ' <span class="lock-badge">Locked by Admin</span>'; }
    var h = '';

    // --- Account & Cloud Sync (Tab) + Change password (ours, kept) ---
    // jm-v214: the three buttons sit on the same line as the account
    // name/status (his call 2026-12-05) — name + "Signed in" on the
    // left, Sync now / Switch / Sign out compact on the right, so the
    // row is one line. No "Admin" label anywhere here (his call: it
    // still said Admin).
    var acct;
    if (u) {
      acct = '<div class="setting-row">' +
        '<div style="min-width:0;flex-shrink:1"><div class="setting-label" style="font-size:16px">' + esc(u.username) + '</div>' +
        '<div class="setting-desc">Signed in</div></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:nowrap;flex-shrink:0">' +
        '<button class="btn-outline" style="padding:8px 10px;font-size:12.5px" data-action="sync-now">Sync now</button>' +
        '<button class="btn-outline" style="padding:8px 10px;font-size:12.5px" data-action="switch-account">Switch</button>' +
        '<button class="btn-outline" style="padding:8px 10px;font-size:12.5px" data-action="signout">Sign out</button></div></div>';
      acct += row('Change password', 'Set a new password for this account',
        '<button class="btn-outline" data-action="changepw-show">Change</button>');
      if (App._showChangePw) {
        acct += '<div class="setting-row" style="flex-direction:column;align-items:stretch;gap:8px">' +
          '<label class="fl" style="margin:0">New password</label>' + pwField('cp-new', 'New password', 'new-password') +
          '<label class="fl" style="margin:0">Confirm new password</label>' + pwField('cp-confirm', 'Confirm new password', 'new-password') +
          '<button class="btn block" data-action="changepw-go">Save new password</button>' +
          '<div id="cp-msg" style="color:var(--accent);text-align:center;min-height:20px"></div></div>';
        App._showChangePw = false;
      }
    } else {
      acct = row('Not signed in', 'Sign in to sync your playlists across Android, iPhone &amp; web',
        '<button class="btn-gold" data-nav="signin">Sign In</button>');
    }
    h += grp('Account & Cloud Sync', acct);

    // --- Playback & Audio (Tab rows + our extras: volume leveling, gapless,
    // mono, auto-pause, crossfade, balance, EQ link, stream sources link) ---
    var pb = '';
    pb += row('Auto-Queue Similar Songs', 'Keep music playing automatically when a list ends', toggleHTML('autoQueue', st.get('autoQueue')));
    pb += row('Data Saver Mode', 'Saves cellular data while staying crisp &amp; clear', toggleHTML('dataSaver', st.get('dataSaver')));
    pb += row('Playback Speed', 'Current: ' + esc(String(st.get('playbackSpeed') || 1)) + '×',
      sel('playbackSpeed', [{ value: 0.75, label: '0.75×' }, { value: 1, label: '1×' }, { value: 1.25, label: '1.25×' }, { value: 1.5, label: '1.5×' }], st.get('playbackSpeed')));
    pb += row('Volume leveling', 'Every song plays at the same loudness', toggleHTML('volumeLeveling', st.get('volumeLeveling')));
    pb += row('Gapless playback', 'No space between songs', toggleHTML('gapless', st.get('gapless')));
    pb += row('Mono audio', 'Merge left and right — for one earbud', toggleHTML('monoAudio', st.get('monoAudio')));
    pb += row('Auto-pause on disconnect', 'Pause when Bluetooth / headphones disconnect', toggleHTML('autoPauseDisconnect', st.get('autoPauseDisconnect')));
    pb += row('Crossfade', 'Blend songs into each other',
      sel('crossfade', [{ value: 0, label: 'Off' }, { value: 2, label: '2s' }, { value: 4, label: '4s' }, { value: 6, label: '6s' }, { value: 8, label: '8s' }], st.get('crossfade')));
    pb += row('Left / Right balance', 'Shift volume left or right',
      '<input type="range" min="-1" max="1" step="0.1" value="' + esc(String(st.get('balance') || 0)) + '" data-setting-range="balance" style="width:130px">');
    pb += linkRow('Audio & Equalizer', 'Presets, custom sliders, volume leveling, crossfade', 'eq');
    pb += linkRow('Stream sources', 'WEB_REMIX, TVHTML5, visionOS, WEB_CREATOR, SABR', 'sources');
    h += grp('Playback & Audio', pb);

    // --- Kosher Filters & PIN Locks (Tab) ---
    // Acapella Only stays STRICT per-song title match (catalog.acapellaOnly
    // in applySetting) — this row only toggles it, the logic is untouched.
    var kf = '';
    kf += row('Sefira / Acapella Only', 'Show vocal &amp; acapella tracks only', toggleHTML('acapellaOnly', st.get('acapellaOnly')));
    // jm-v227: No Acapella — hide vocal & acapella tracks. Both switches
    // off shows everything.
    kf += row('No Acapella', 'Hide vocal &amp; acapella tracks', toggleHTML('noAcapella', st.get('noAcapella')));
    // jm-v204: automatic Sefira / Three Weeks mode — Acapella Only turns
    // on by itself on those dates (16 Nisan to 5 Sivan, 17 Tammuz to 9
    // Av). The row says so while it is on. The manual switch above still
    // works — turning it on always turns the filter on.
    var _sefiraName = null;
    try { _sefiraName = (window.HebrewCal && st.get('autoSefira') !== false) ? HebrewCal.sefiraName(new Date()) : null; } catch (e) {}
    kf += row('Sefirat HaOmer &amp; Three Weeks mode',
      _sefiraName ? 'On now — Acapella Only is on for ' + _sefiraName : 'Acapella Only turns on by itself from 16 Nisan to 5 Sivan and from 17 Tammuz to 9 Av',
      toggleHTML('autoSefira', st.get('autoSefira') !== false));
    kf += row('Women &amp; Mixed Voices' + (al.womenVoices ? lockBadge() : ''),
      (st.get('voiceFilter') === 'hide-women' ? 'Hidden — women’s artists and songs are not shown' : 'Shown') +
      (al.womenVoices ? ' — locked by the admin' : (st.get('pinLockVoices') && st.get('pin') ? ' — PIN protected' : '')),
      toggleHTML('voiceFilterToggle', st.get('voiceFilter') !== 'hide-women', !!al.womenVoices));
    kf += row('Block Videos' + (al.videos ? lockBadge() : ''),
      'Hide the Videos tab and play audio only' +
      (al.videos ? ' — locked by the admin' : (st.get('pinLockVideos') && st.get('pin') ? ' — PIN protected' : '')),
      toggleHTML('blockVideos', st.get('blockVideos'), !!al.videos));
    kf += row('Change Filter PIN', st.get('pin') ? 'PIN is set — changing Block videos / Women’s voices asks for it' : 'No PIN set yet',
      '<button class="btn-outline" data-action="pin-setup">' + (st.get('pin') ? 'Change PIN' : 'Set PIN') + '</button>');
    h += grp('Kosher Filters & PIN Locks', kf);

    // --- Appearance: theme picker (Task B) ---
    var th = '<div class="setting-row" style="flex-direction:column;align-items:stretch;gap:8px">' +
      '<div class="setting-label">Theme</div><div class="theme-pills">' +
      '<button class="theme-pill' + (theme === 'gold' ? ' active' : '') + '" data-action="theme-pick" data-theme="gold">Dark Gold</button>' +
      '<button class="theme-pill' + (theme === 'oled' ? ' active' : '') + '" data-action="theme-pick" data-theme="oled">Pure Black</button>' +
      '<button class="theme-pill' + (theme === 'midnight' ? ' active' : '') + '" data-action="theme-pick" data-theme="midnight">Midnight</button>' +
      '</div></div>';
    h += grp('Appearance', th);

    // --- Streaming, Data & Storage (ours; Tab has no such section) ---
    var dlCount = Object.keys(st.get('downloads') || {}).length;
    var dlBytes = App.player && App.player.native ? (App.player._call('getDownloadSize') || 0) : 0;
    var dlSize = (typeof dlBytes === 'number' && dlBytes > 0) ? (dlBytes / 1048576).toFixed(1) + ' MB' : (dlCount ? 'about ' + (dlCount * 5) + ' MB' : '0 MB');
    var cacheBytes = App.player ? App.player._call('getCacheSize') : undefined;
    var cacheTxt = (typeof cacheBytes === 'number' && cacheBytes > 0) ? (cacheBytes / 1048576).toFixed(1) + ' MB' : '—';
    var ds = '';
    ds += row('Wi-Fi Audio Quality', 'Stream quality on Wi-Fi',
      sel('audioQualityWifi', ['high', 'medium', 'low'], st.get('audioQualityWifi')));
    ds += row('Mobile Data Audio Quality', 'Stream quality on mobile data',
      sel('audioQualityMobile', ['high', 'medium', 'low'], st.get('audioQualityMobile')));
    ds += row('Default Video Quality', 'Quality when a video plays',
      sel('videoQuality', ['auto', '1080p', '720p', '360p', '144p'], st.get('videoQuality') || 'auto'));
    ds += row('Offline-only mode', 'Show just downloaded songs when there is no signal', toggleHTML('offlineOnly', st.get('offlineOnly')));
    ds += row('Wi-Fi-only downloads', 'Downloads wait for Wi-Fi', toggleHTML('wifiOnlyDownloads', st.get('wifiOnlyDownloads')));
    ds += row('Download quality', 'For songs downloaded for offline',
      sel('downloadQuality', [
        { value: 'low', label: 'Low — about 2 MB a song' },
        { value: 'normal', label: 'Normal — about 5 MB a song' },
        { value: 'high', label: 'High — about 10 MB a song' }
      ], st.get('downloadQuality') || 'normal'));
    ds += row('Storage &amp; Cache', dlCount + ' download' + (dlCount === 1 ? '' : 's') + ' • ' + dlSize + ' • cache ' + cacheTxt,
      '<button class="btn-outline" data-action="clear-cache">Clear Cache</button>');
    h += grp('Streaming, Data & Storage', ds);

    // --- Song Recognition (AudD): own token lifts the shared limit ---
    var sr = row('Song recognition token',
      'Optional — paste your own AudD token if Recognize a song hits its limit',
      '<span style="display:flex;gap:6px;align-items:center">' +
      '<input id="audd-token" class="txt" style="width:130px;padding:9px 10px;font-size:13px" ' +
      'placeholder="AudD token" autocomplete="off" value="' + esc(st.get('auddToken') || '') + '">' +
      '<button class="btn-outline" data-action="save-audd-token">Save</button></span>');
    h += grp('Song Recognition', sr);

    // --- Headphones, Car & Screen (ours) ---
    var hc = '';
    hc += row('Double-Tap Headset Button', 'What a double-tap on the headset does',
      sel('headsetDoubleTap', [{ value: 'next', label: 'Next track' }, { value: 'prev', label: 'Previous track' }, { value: 'play-pause', label: 'Play / Pause' }], st.get('headsetDoubleTap')));
    hc += row('Triple-Tap Headset Button', 'What a triple-tap on the headset does',
      sel('headsetTripleTap', [{ value: 'next', label: 'Next track' }, { value: 'prev', label: 'Previous track' }, { value: 'play-pause', label: 'Play / Pause' }], st.get('headsetTripleTap')));
    hc += row('Android Auto', App.player && App.player.native
      ? 'Ready — your library is shared with the car'
      : 'Available in the Android app — the car library is shared when you play from your phone',
      App.player && App.player.native ? '<span class="pill green">Ready</span>' : '<span class="pill">Android app</span>');
    hc += row('Keep Screen Awake', 'Prevent screen dimming during Lyrics or Driving', toggleHTML('keepAwake', st.get('keepAwake')));
    h += grp('Headphones, Car & Screen', hc);

    // jm-v184: the Admin Control Center row is GONE from the regular
    // app — the admin lives ONLY in the separate admin page
    // (admin.html). No admin entry here, for anyone.

    // --- Stream G: Your Listening & Taste ---
    var lt = '';
    lt += linkRow('Your Year', 'Your ' + new Date().getFullYear() + ' in music — top songs, singers, streaks', 'year');
    lt += linkRow('All-time Stats', 'Total time, most-played songs, singers and albums', 'stats');
    lt += linkRow('Your Taste', 'How the app reads your taste — ban singers or songs', 'taste');
    lt += row('Private session', App.store.get('privateSession') ? 'On — plays are not recorded, mixes and stats are untouched' : 'Off — plays are recorded as usual', toggleHTML('privateSession', st.get('privateSession')));
    lt += row('Home changes with time of day', 'Morning, afternoon, evening and night show different picks', toggleHTML('timeOfDayHome', st.get('timeOfDayHome') !== false));
    h += grp('Your Listening & Taste', lt);

    // --- App & Updates (ours) ---
    var au = '';
    au += row(App.appVersionLabel(),
      App.catalog.songs.length.toLocaleString() + ' songs • ' + App.catalog.artists.length + ' singers • ' + App.catalog.albums.length.toLocaleString() + ' albums', '');
    au += row('Check for updates &amp; refresh catalog', 'Check for a new app version and pull the newest songs from the server',
      '<button class="btn-outline" data-action="check-updates">Check now</button>');
    h += grp('App & Updates', au);
    return h;
  };

  Screens.eq = function () {
    if (!App.player) return '<div class="empty">Loading…</div>'; // v1.36 (#61)
    var st = App.store;
    var presets = ['Flat', 'Bass Boost', 'Vocal', 'Warm', 'Concert'];
    var bands = ['60 Hz', '250 Hz', '1 kHz', '4 kHz', '12 kHz'];
    var h = '<div class="group"><h3>Equalizer</h3>' +
      '<div class="setrow"><span class="mid"><span class="t">Equalizer</span><span class="s">' + (App.player.native ? '5-band, applied by the native player' : 'Stored here — the web player cannot change YouTube audio, so EQ works in the Android app') + '</span></span>' + toggleHTML('eqEnabled', st.get('eqEnabled')) + '</div>' +
      '<div class="presets">' + presets.map(function (p) { return '<button class="' + (st.get('eqPreset') === p ? 'on' : '') + '" data-action="eq-preset" data-p="' + esc(p) + '">' + esc(p) + '</button>'; }).join('') + '</div>' +
      '<div class="eqrow" style="margin-top:12px">' + bands.map(function (b, i) {
        return '<div class="eqcol"><input type="range" min="-12" max="12" step="1" value="' + (st.get('eqBands')[i] || 0) + '" data-eq-band="' + i + '"><span class="db" id="eq-db-' + i + '">' + (st.get('eqBands')[i] || 0) + ' dB</span><span class="hz">' + b + '</span></div>';
      }).join('') + '</div></div>' +
      '<div class="group"><h3>Sound</h3>' +
      settingRow('volumeLeveling', 'Volume leveling', 'Every song plays at the same loudness') +
      '<div class="setrow"><span class="mid"><span class="t">Crossfade</span><span class="s">Blend songs into each other</span></span><select class="sel" data-setting-select="crossfade">' +
      [0, 2, 4, 6, 8].map(function (v) { return '<option value="' + v + '"' + (st.get('crossfade') === v ? ' selected' : '') + '>' + (v === 0 ? 'Off' : v + 's') + '</option>'; }).join('') + '</select></div>' +
      settingRow('gapless', 'Gapless playback', 'No space between songs') +
      settingRow('monoAudio', 'Mono audio', 'Merge left and right — for one earbud') +
      '<div class="setrow"><span class="mid"><span class="t">Left / Right balance</span><span class="s">Shift volume left or right</span></span><input type="range" min="-1" max="1" step="0.1" value="' + st.get('balance') + '" data-setting-range="balance" style="width:130px"></div></div>';
    return h;
  };

  function bindEQ() {
    document.querySelectorAll('[data-eq-band]').forEach(function (el) {
      el.addEventListener('input', function () {
        var i = parseInt(el.dataset.eqBand, 10);
        var bands = App.store.get('eqBands'); bands[i] = parseInt(el.value, 10);
        App.store.set('eqBands', bands);
        App.store.set('eqPreset', 'Custom');
        App.stampSettings(); App.syncSoon();
        var db = $('#eq-db-' + i); if (db) db.textContent = el.value + ' dB';
        // v1.16: the slider is in dB (-12..12) but the native bridge
        // takes millibels — the old code sent the raw dB value, so a
        // +12 dB slider moved the EQ by 0.12 dB (inaudible).
        App.player._call('setEqBand', [i, parseInt(el.value, 10) * 100]);
      });
    });
  }

  Screens.sources = function () {
    var src = App.store.get('streamSources');
    function card(id, name, desc, group) {
      // v1.16: WEB_CREATOR needs a YouTube sign-in the app does not have
      // and is never actually tried — show it disabled instead of an
      // ON toggle that does nothing.
      if (id === 'WEB_CREATOR') {
        return '<div class="setrow" style="opacity:.55"><span class="ic">▶</span><span class="mid"><span class="t">' + esc(name) + '</span><span class="s">' + esc(desc) + ' — needs a YouTube sign-in, not available</span></span><span class="lt">Off</span></div>';
      }
      return '<div class="setrow"><span class="ic">▶</span><span class="mid"><span class="t">' + esc(name) + '</span><span class="s">' + esc(desc) + '</span></span>' + toggleHTML('src:' + id, !!src[id]) + '</div>';
    }
    return '<p style="color:var(--muted);line-height:1.5;margin-bottom:6px">If a song will not play, the app tries the next source automatically. SABR is off by default.</p>' +
      '<div class="group"><h3>Web clients</h3>' +
      card('WEB_REMIX', 'WEB_REMIX', 'YouTube Music web client: the primary client') +
      card('TVHTML5', 'TVHTML5', 'YouTube TV client: anonymous fallback, no sign-in needed') + '</div>' +
      '<div class="group"><h3>Native clients</h3>' +
      card('visionOS', 'visionOS', 'Apple direct-URL client: most reliable fallback, no cipher or sign-in') + '</div>' +
      '<div class="group"><h3>Creator clients</h3>' +
      card('WEB_CREATOR', 'WEB_CREATOR', 'YouTube Studio web client: requires sign-in') + '</div>' +
      '<div class="group"><h3>Experimental</h3>' +
      card('SABR', 'SABR streaming', 'Stream via the SABR protocol instead of a direct URL. Off by default; takes effect on the next track.') + '</div>';
  };

  /* ---------- sign-in ---------- */
  /* ---------- sign-in (v1.24) ----------
     Tab's WEB app look: gold/dark card, "Sign In to Sync" / "Create
     Account" tabs, username + password, Cancel + gold submit button.
     The backend is UNCHANGED (Supabase, username@jm-users.local, the
     existing api.js signin/signup). Sign-in stays OPTIONAL unless the
     admin's Require Login setting is on — Tab forces it, we do not. */
  Screens.signin = function () {
    var mode = App._authMode || 'signin';
    var connected = App.api.connected();
    return '<div class="centerbox"><div class="auth-card"><div class="logo">♪</div>' +
      '<h2 style="text-align:center;font-size:24px">' + (mode === 'signup' ? 'Create Account' : 'Sign In to Sync') + '</h2>' +
      '<p style="text-align:center;color:var(--muted);margin:10px 0 20px;line-height:1.5">Your playlists, favorites and settings<br>follow you across Android, iPhone and PC.</p>' +
      (connected ? '' : '<div class="lyr-note">The sign-in server is not connected yet (BACKEND_URL is not set). You can still use the whole app without signing in — sign-in will work once the backend is live.</div>') +
      '<div class="seg-tabs"><button class="seg-btn' + (mode === 'signin' ? ' on' : '') + '" data-action="auth-tab" data-mode="signin">Sign In</button>' +
      '<button class="seg-btn' + (mode === 'signup' ? ' on' : '') + '" data-action="auth-tab" data-mode="signup">Create Account</button></div>' +
      '<label class="fl">Username</label><input id="si-user" class="txt" placeholder="Username" autocomplete="username">' +
      '<label class="fl">Password</label>' + pwField('si-pass', 'Password', mode === 'signup' ? 'new-password' : 'current-password') +
      '<button class="btn btn-gold block" data-action="signin-go" style="margin-top:16px">' + (mode === 'signup' ? 'Create Account' : 'Sign In') + '</button>' +
      '<button class="btn ghost block" data-action="auth-cancel">Cancel</button>' +
      '<div id="si-msg" style="color:var(--accent);text-align:center;margin-top:14px;min-height:20px"></div></div></div>';
  };

  function bindSignin() {
    var go = function () {
      var mode = App._authMode || 'signin';
      var u = ($('#si-user') || {}).value || '', p = ($('#si-pass') || {}).value || '';
      var msg = $('#si-msg');
      if (!u.trim() || !p) { if (msg) msg.textContent = 'Enter a username and password.'; return; }
      if (!App.api.connected()) { if (msg) msg.textContent = 'The sign-in server is not connected yet.'; return; }
      var call = mode === 'signup' ? App.api.signup(u.trim(), p) : App.api.signin(u.trim(), p);
      call.then(function (r) {
        if (r.error) { if (msg) msg.textContent = r.error === 'no-backend' ? 'The sign-in server is not connected yet.' : String(r.error); return; }
        if (r.token) {
          // v1.16: keep the per-user locks from the profile — the old
          // code stored only username/token/isAdmin and dropped them,
          // so admin locks never applied to anyone.
          // v1.34 (#5): store the profile's canonical username (and id),
          // not the raw typed name — "Shloime" stored as-is made _getUid
          // look up a profile that does not exist, so sync never worked.
          var cu = (r.user && r.user.username) || u.trim();
          App.store.set('user', { username: cu, token: r.token, refreshToken: r.refreshToken || null, sessionSavedAt: Date.now(), isAdmin: !!(r.user && r.user.isAdmin), locks: (r.user && r.user.locks) || {}, maxDevices: (r.user && r.user.maxDevices) || 0, id: (r.user && r.user.id) || null });
          saveNativeSession(App.store.get('user'));
          App.applyUserLocks();
          toast('Signed in as ' + u.trim());
          // v1.24: union-merge, never a wholesale overwrite (see
          // App.mergeSyncData) — local favorites/playlists/history that
          // are not on the server yet are KEPT.
          // v1.34 (#10): push the merged state back, so a sign-in on a
          // fresh origin uploads the local library instead of only
          // pulling. No push if the pull failed (fail closed).
          App.syncAfterSignin();
          App.go('home');
        } else if (msg) msg.textContent = 'Could not sign in — check the username and password.';
      });
    };
    document.querySelectorAll('[data-action="signin-go"]').forEach(function (b) { b.addEventListener('click', function () { go(); }); });
  }

  /* ---------- admin (in-app control center) ---------- */
  Screens.admin = function () {
    var u = App.store.get('user');
    // v1.20: the Admin Panel opens to a sign-in page ONLY. Everything
    // (tabs, users, songs, lyrics, banner, curated, activity, Require
    // Login) stays hidden until an admin signs in. Before this, a
    // signed-out visitor saw the whole panel — tabs, the Add account form,
    // Accounts (0), Everyone / Require Login — with only a "Sign in"
    // button on top.
    if (!u || !u.isAdmin) {
      return '<div class="centerbox"><div class="logo">♪</div>' +
        '<h2 style="text-align:center;font-size:24px">Admin Panel</h2>' +
        '<p style="text-align:center;color:var(--muted);margin:10px 0 20px;line-height:1.5">' +
        (u ? 'You are signed in as ' + esc(u.username) + ', which is not an admin account. Sign in with an admin account.' : 'Sign in with an admin account to manage users, songs, lyrics and the announcement banner.') + '</p>' +
        '<label class="fl">Username</label><input id="si-user" class="txt" placeholder="Username" autocomplete="username">' +
        '<label class="fl">Password</label>' + pwField('si-pass', 'Password', 'current-password') +
        '<button class="btn block" data-action="admin-signin-go">Sign in</button>' +
        '<div id="si-msg" style="color:var(--pink);text-align:center;margin-top:14px;min-height:20px"></div></div>';
    }
    var tabs = [['users', 'Users'], ['signups', 'Sign-ups'], ['songs', 'Songs'], ['lyrics', 'Lyrics'], ['banner', 'Banner'], ['curated', 'Curated'], ['activity', 'Activity']];
    var h = '';
    if (!App.api.connected()) {
      h += '<div class="lyr-note">The admin server is not connected yet (BACKEND_URL is not set). Banner and curated playlists below are saved on this device for now and will sync once the backend is live.</div>';
    }
    h += '<div class="admin-tabs">' + tabs.map(function (t) {
      return '<button class="' + (App.adminTab === t[0] ? 'on' : '') + '" data-action="admin-tab" data-tab="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div><div id="admin-body">' + adminTabHTML() + '</div>';
    return h;
  };

  function adminTabHTML() {
    var tab = App.adminTab, st = App.store;
    if (tab === 'users') {
      var users = App._adminUsers || [];
      var defMax = parseInt((App._adminSettings && App._adminSettings['default_max_devices']) || '0', 10) || 0;
      return '<div class="group"><h3>Add account</h3>' +
        '<label class="fl">Username</label><input id="au-user" class="txt" placeholder="Username">' +
        '<label class="fl">Password</label>' + pwField('au-pass', 'Password', '') +
        // v1.24 (Task M): locks + max devices set at create time.
        '<label class="fl">Locks for this account (blocked from the start)</label>' +
        '<div class="checkrow"><label><input type="checkbox" id="au-lock-videos"> Videos blocked</label>' +
        '<label><input type="checkbox" id="au-lock-women"> Women’s voices blocked</label>' +
        '<label><input type="checkbox" id="au-lock-downloads"> Downloads blocked</label></div>' +
        '<label class="fl">Max devices (0 = unlimited, blank = the default below: ' + (defMax === 0 ? 'unlimited' : defMax) + ')</label>' +
        '<input id="au-maxdev" class="txt" type="number" min="0" placeholder="' + defMax + '">' +
        '<button class="btn block" data-action="admin-create-user">Create account</button></div>' +
        '<div class="group"><h3>Accounts (' + users.length + ')</h3>' +
        (users.partial ? '<p style="color:var(--muted);line-height:1.5">Account names loaded. Locks and max devices could not be read right now, so those lines below may not be exact — do not change them until they load fully.</p>' : '') +
        (users.length ? users.map(function (x) {
          return '<div class="logrow"><b>' + esc(x.username) + '</b> ' + (x.isAdmin ? '<span class="pill pink">Admin</span>' : '') + (x.disabled ? ' <span class="pill red">Disabled</span>' : '') +
            '<div class="lt">Locks: videos ' + (x.locks && x.locks.videos ? 'blocked' : 'allowed') + ' • women’s voices ' + (x.locks && x.locks.womenVoices ? 'blocked' : 'allowed') + ' • downloads ' + (x.locks && x.locks.downloads ? 'blocked' : 'allowed') + ' • max devices: ' + (x.maxDevices || '—') + '</div>' +
            '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">' +
            '<button class="btn ghost" data-action="admin-toggle-lock" data-u="' + esc(x.username) + '" data-lock="videos">Videos: ' + (x.locks && x.locks.videos ? 'blocked' : 'allowed') + '</button>' +
            '<button class="btn ghost" data-action="admin-toggle-lock" data-u="' + esc(x.username) + '" data-lock="womenVoices">Women’s voices: ' + (x.locks && x.locks.womenVoices ? 'blocked' : 'allowed') + '</button>' +
            '<button class="btn ghost" data-action="admin-toggle-lock" data-u="' + esc(x.username) + '" data-lock="downloads">Downloads: ' + (x.locks && x.locks.downloads ? 'blocked' : 'allowed') + '</button></div>' +
            '<div style="display:flex;gap:8px;margin-top:8px;align-items:center"><span class="lt">Max devices (0 = unlimited)</span>' +
            '<input id="amd-' + esc(x.username) + '" class="txt" type="number" min="0" value="' + (x.maxDevices || 0) + '" style="width:70px">' +
            '<button class="btn ghost" data-action="admin-set-maxdev" data-u="' + esc(x.username) + '">Save</button></div>' +
            '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">' +
            '<button class="btn ghost" data-action="admin-reset-pass" data-u="' + esc(x.username) + '">Reset password</button>' +
            '<button class="btn ghost" data-action="admin-force-signout" data-u="' + esc(x.username) + '">Force sign-out</button>' +
            // v1.24 (Task M): disable / enable + delete (delete asks first).
            '<button class="btn ghost" data-action="admin-toggle-disable" data-u="' + esc(x.username) + '">' + (x.disabled ? 'Enable account' : 'Disable account') + '</button>' +
            '<button class="btn danger" data-action="admin-delete-user" data-u="' + esc(x.username) + '">Delete account</button></div></div>';
        }).join('') : '<div class="empty">' + (App._adminUsersFailed ? 'Could not load accounts right now. Your sign-in stays as it is — leave this screen and come back, or reopen Admin, to try again.' + (App.api._adminDiag ? '<div style="font-size:12px;margin-top:10px;word-break:break-word">Details: ' + esc(App.api._adminDiag) + '</div>' : '') : 'No accounts loaded. ' + (App.api.connected() ? 'Pulling from the server…' : 'Connect the backend to manage accounts.')) + '</div>') + '</div>' +
        '<div class="group"><h3>Everyone</h3>' +
        '<div class="setrow"><span class="mid"><span class="t">Require Login</span><span class="s">OFF: anyone can open and play. ON: a username and password is needed first.</span></span>' + toggleHTML('requireLogin', st.get('requireLogin')) + '</div>' +
        // v1.24 (Task M): global Default Max Devices for new accounts.
        '<div class="setrow"><span class="mid"><span class="t">Default Max Devices</span><span class="s">New accounts start with this device limit (0 = unlimited). Set it per account above.</span></span>' +
        '<span style="display:flex;gap:8px;align-items:center"><input id="adm-default-maxdev" class="txt" type="number" min="0" value="' + defMax + '" style="width:70px">' +
        '<button class="btn ghost" data-action="admin-save-default-maxdev">Save</button></span></div></div>';
    }
    if (tab === 'signups') {
      // jm-v223: sign-up allowlist. Only a name on this list can create
      // an account. Removing a name stops NEW sign-ups with it; accounts
      // that already exist keep working and can still sign in.
      var allowed = App._allowedUsers || [];
      return '<div class="group"><h3>Who can sign up</h3>' +
        '<p style="color:var(--muted);line-height:1.5;margin-bottom:12px">Only the names on this list can create an account. Anyone else who tries gets told to ask you to add them first. Taking a name off the list stops new sign-ups with it — accounts that already exist keep working.</p>' +
        '<label class="fl">Add a name (the username they will sign up with)</label><input id="as-allow-user" class="txt" placeholder="Username, e.g. yanky">' +
        '<button class="btn block" data-action="admin-allow-add">Add to the list</button></div>' +
        '<div class="group"><h3>Allowed to sign up (' + allowed.length + ')</h3>' +
        (allowed.length ? allowed.map(function (x) {
          return '<div class="logrow"><b>' + esc(x.username) + '</b>' +
            '<div style="display:flex;gap:8px;margin-top:8px"><button class="btn danger" data-action="admin-allow-remove" data-u="' + esc(x.username) + '">Remove</button></div></div>';
        }).join('') : '<div class="empty">Nobody is on the list yet — nobody new can sign up until you add a name.</div>') + '</div>';
    }
    if (tab === 'songs') {
      return '<div class="group"><h3>Add a song / video live</h3>' +
        '<label class="fl">YouTube link</label><input id="as-url" class="txt" placeholder="https://www.youtube.com/watch?v=…">' +
        '<label class="fl">Title</label><input id="as-title" class="txt" placeholder="Song title">' +
        '<label class="fl">Singer</label><input id="as-artist" class="txt" placeholder="Singer name">' +
        '<label class="fl">Album (leave empty for a single)</label><input id="as-album" class="txt" placeholder="Album name">' +
        // v1.24 (Task M): voice / acapella / sefira flags + year. The
        // overlay_songs table has no columns for these yet (see api.js),
        // so they are saved with the song on this device until a migration
        // adds them server-side — the form still collects them.
        '<label class="fl">Voice</label><select id="as-voice" class="sel" style="width:100%"><option value="men">Men’s voices</option><option value="women">Women’s voices</option><option value="mixed">Mixed voices</option><option value="women-mixed">Women’s mixed voices</option></select>' +
        '<label class="fl">Year</label><input id="as-year" class="txt" type="number" min="1900" max="2100" placeholder="e.g. 2024">' +
        '<div class="checkrow" style="margin-top:12px"><label><input type="checkbox" id="as-acapella"> Acapella / Sefira (no instruments)</label></div>' +
        '<button class="btn block" data-action="admin-add-song">Add song</button></div>' +
        '<div class="group"><h3>Hide</h3>' +
        '<label class="fl">Hide a song (YouTube video ID)</label><input id="as-hide-song" class="txt" placeholder="Video ID, e.g. 8Be-_tkVljQ">' +
        '<button class="btn ghost block" data-action="admin-hide-song">Hide song globally</button>' +
        '<label class="fl">Hide a singer (singer name)</label><input id="as-hide-artist" class="txt" placeholder="Singer name, e.g. Ishay Ribo">' +
        '<button class="btn ghost block" data-action="admin-hide-artist">Hide singer globally</button></div>' +
        // v1.24 (Task M): unhide — hide-only before.
        '<div class="group"><h3>Unhide</h3>' +
        '<label class="fl">Unhide a song (YouTube video ID)</label><input id="as-unhide-song" class="txt" placeholder="Video ID, e.g. 8Be-_tkVljQ">' +
        '<button class="btn ghost block" data-action="admin-unhide-song">Unhide song globally</button>' +
        '<label class="fl">Unhide a singer (singer name)</label><input id="as-unhide-artist" class="txt" placeholder="Singer name, e.g. Ishay Ribo">' +
        '<button class="btn ghost block" data-action="admin-unhide-artist">Unhide singer globally</button></div>';
    }
    if (tab === 'lyrics') {
      // v1.16: prefill from the lyrics screen's "Add lyrics" shortcut.
      var pre = App._lyricsPrefill || ''; App._lyricsPrefill = '';
      return '<div class="group"><h3>Add / edit lyrics</h3>' +
        '<label class="fl">Song (YouTube video ID)</label><input id="al-vid" class="txt" placeholder="Video ID" value="' + esc(pre) + '">' +
        // v1.24 (Task M): leaving the lyrics blank REMOVES the admin
        // override (the old code rejected a blank field).
        '<label class="fl">Lyrics (leave blank to remove the admin override for this song)</label><textarea id="al-text" class="txt" placeholder="Paste the lyrics, in the language of the song…"></textarea>' +
        '<button class="btn block" data-action="admin-save-lyrics">Save lyrics</button></div>';
    }
    if (tab === 'banner') {
      return '<div class="group"><h3>Home announcement banner</h3>' +
        '<label class="fl">Banner text (empty clears it)</label><textarea id="ab-text" class="txt">' + esc(st.get('banner') || '') + '</textarea>' +
        '<button class="btn block" data-action="admin-save-banner">Save banner</button>' +
        '<button class="btn ghost block" data-action="admin-clear-banner">Clear banner</button></div>';
    }
    if (tab === 'curated') {
      var cur = st.get('curated') || [];
      return '<div class="group"><h3>Curated playlists</h3>' +
        '<label class="fl">Name (e.g. Shabbos, Wedding)</label><input id="ac-name" class="txt" placeholder="Playlist name">' +
        // v1.24 (Task M): description field.
        '<label class="fl">Description (optional — shows under the name)</label><input id="ac-desc" class="txt" placeholder="What is this playlist for?">' +
        '<label class="fl">Songs (YouTube video IDs, one per line)</label><textarea id="ac-songs" class="txt" placeholder="8Be-_tkVljQ&#10;E01BBtVXHWA"></textarea>' +
        '<button class="btn block" data-action="admin-save-curated">Add curated playlist</button></div>' +
        (cur.length ? cur.map(function (p) {
          return '<div class="logrow"><b>' + esc(p.name) + '</b>' + (p.description ? '<div>' + esc(p.description) + '</div>' : '') + '<div class="lt">' + (p.songs || []).length + ' songs • shows on everyone’s Home</div>' +
            '<div style="margin-top:8px"><button class="btn danger" data-action="admin-delete-curated" data-id="' + esc(p.id) + '">Delete</button></div></div>';
        }).join('') : '<div class="empty">No curated playlists yet.</div>');
    }
    if (tab === 'activity') {
      var log = App._adminActivity || [];
      return '<div class="group"><h3>Activity log</h3>' +
        '<div style="display:flex;gap:10px;margin-bottom:10px"><select class="sel" id="aa-filter" style="flex:1"><option value="">All activity</option><option>sign-in</option><option>account</option><option>lock</option><option>force-signout</option><option>song</option><option>lyrics</option><option>banner</option></select>' +
        '<input id="aa-q" class="txt" style="flex:1" placeholder="Search by username…"></div>' +
        '<button class="btn ghost block" data-action="admin-load-activity">Search</button></div>' +
        (log.length ? log.map(function (e) {
          return '<div class="logrow"><b>' + esc(e.action || '') + '</b> — ' + esc(e.username || '') + '<div>' + esc(e.detail || '') + '</div><div class="lt">' + (e.at ? new Date(e.at).toLocaleString() : '') + '</div></div>';
        }).join('') : '<div class="empty">No activity loaded. ' + (App.api.connected() ? 'Tap Search to load the log.' : 'Connect the backend to see the live log.') + '</div>');
    }
    return '';
  }

  App.bindAdmin = function (force) {
    // v1.20: only fetch the users list for an admin. A signed-out visitor
    // sees only the sign-in page, so there is nothing to load for them.
    var cu = App.store.get('user');
    if (!cu || !cu.isAdmin) return;
    // jm-v233: bindAdmin runs on every admin render, and a failed
    // load re-renders — without a guard that loop hammered the auth
    // endpoint with refresh attempts. One attempt per 30s unless
    // forced (account created/deleted).
    var nowMs = Date.now();
    if (!force && App._adminBindAt && nowMs - App._adminBindAt < 30000) return;
    App._adminBindAt = nowMs;
    // jm-v225: the sign-in is supposed to stay — but the access token
    // lasts 1 hour and the refresh can fail (invalid refresh token),
    // which left the list showing "Pulling from the server…" forever
    // with no accounts and no explanation. Validate first so a dead
    // session shows a clear sign-in message instead of a stuck spinner.
    App.api.validateSession().then(function (ok) {
      if (!ok) { App._adminUsersFailed = 'session'; if (App.route === 'admin') App.render(); return; }
      App._adminUsersFailed = null;
    if (App.api.connected()) {
      App.api.adminUsers().then(function (r) {
        if (r && !r.error && Array.isArray(r)) {
          // v1.18: only re-render when the users list actually CHANGED.
          // The old code re-rendered on every fetch, and every render
          // re-fetched — an infinite render loop that starved the UI
          // (the admin screen spun forever, on the phone and in tests).
          var old = App._adminUsers || [];
          var same = old.length === r.length && r.every(function (u, i) {
            return old[i] && old[i].username === u.username && old[i].isAdmin === u.isAdmin &&
              (old[i].maxDevices || 0) === (u.maxDevices || 0);
          });
          App._adminUsers = r;
          App._adminUsersFailed = null;
          if (!same && App.route === 'admin') App.render();
        } else if (r === null || (r && r.error)) {
          // The fetch failed (bad/expired session) — mark it so the
          // Users tab says so plainly instead of "Pulling…" forever.
          App._adminUsersFailed = 'load';
          if (App.route === 'admin') App.render();
        }
      });
    }
    // v1.24: the global admin settings (Default Max Devices) for the
    // Users tab. Re-renders once when they arrive, only if they changed.
    if (App.api.connected()) {
      App.api.adminSettings().then(function (o) {
        var next = o || {};
        if (JSON.stringify(next) !== JSON.stringify(App._adminSettings)) {
          App._adminSettings = next;
          if (App.route === 'admin' && App.adminTab === 'users') App.render();
        }
      });
    }
    // jm-v223: the sign-up allowlist for the Sign-ups tab. Re-renders
    // once when it arrives, only if it changed.
    if (App.api.connected()) {
      App.api._req('GET', '/rest/v1/allowed_users?select=username,created_at&order=username').then(function (rows) {
        var next = (rows && !rows.error && Array.isArray(rows)) ? rows : [];
        if (JSON.stringify(next) !== JSON.stringify(App._allowedUsers || [])) {
          App._allowedUsers = next;
          if (App.route === 'admin' && App.adminTab === 'signups') App.render();
        }
      });
    }
    });
  };

  /* ---------- extra actions (second delegation layer) ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-action]');
    // jm-v243: tapping a search result is what saves the search.
    var sres = document.getElementById('search-results');
    if (sres && sres.contains(e.target) && (App.searchQ || '').trim().length >= 2 &&
        !(t && /^(show-more-search|recent-search|clear-recent-searches|clear-search)$/.test(t.dataset.action || ''))) {
      saveRecentSearch(App.searchQ);
    }
    if (!t) return;
    var a = t.dataset.action, d = t.dataset;
    // Tapping the username pill when already signed in must NOT open
    // the whole Settings page — just say who is signed in.
    if (a === 'whoami') { var wu = App.store.get('user'); if (wu) toast('Signed in as ' + wu.username); return; }
    if (a === 'clear-search') { clearRecognizeResult(); App.searchQ = ''; var i = $('#search-input'); if (i) { i.value = ''; } var r = $('#search-results'); if (r) r.innerHTML = searchResultsHTML(''); return; }
    if (a === 'recent-search') {
      clearRecognizeResult();
      // Re-run a recent search: fill the box and show its results.
      var rq = (d.q || '').trim();
      if (!rq) return;
      App.searchQ = rq; saveRecentSearch(rq);
      var ri = $('#search-input'); if (ri) { ri.value = rq; ri.focus(); }
      var rr = $('#search-results'); if (rr) rr.innerHTML = searchResultsHTML(rq);
      return;
    }
    if (a === 'clear-recent-searches') {
      App.store.set('recentSearches', []);
      var cr = $('#search-results'); if (cr) cr.innerHTML = searchResultsHTML(App.searchQ || '');
      toast('Recent searches cleared'); return;
    }
    if (a === 'goto-setting') {
      var nav2 = t.dataset.nav2, key = t.dataset.key, label = t.dataset.label;
      if (t.dataset.act === 'sleep-menu') { openSleepMenu(); return; }
      if (t.dataset.act) { handleAction(t.dataset.act, t.dataset); return; }
      if (nav2) { App.go(nav2); return; }
      App._highlightSetting = { key: key || '', label: label || '' };
      App.go('settings');
      return;
    }
    // v1.18: Singers page — clear the search box, switch grid/list layout.
    if (a === 'clear-singers-search') {
      App.singersQ = '';
      var si = $('#singers-input'); if (si) { si.value = ''; si.focus(); }
      var sr = $('#singers-results'); if (sr) sr.innerHTML = singersResultsHTML();
      refreshSingersAZ();
      return;
    }
    // jm-v195: the three small Singers buttons (Sort / Select / List).
    if (a === 'singers-sort') {
      App._singersSort = App._singersSort === 'za' ? 'az' : 'za';
      App._singersShown = 60;
      App.render(); return;
    }
    if (a === 'toggle-singer-select') {
      App._singerSelectMode = !App._singerSelectMode;
      if (!App._singerSelectMode) App._selectedSingers = {};
      App.render(); return;
    }
    if (a === 'toggle-singers-layout') {
      App.singersLayout = App.singersLayout === 'list' ? 'grid' : 'list';
      App.render(); return;
    }
    if (a === 'show-more-singers') {
      App._singersShown = (App._singersShown || 60) + 60;
      var sr3 = $('#singers-results'); if (sr3) sr3.innerHTML = singersResultsHTML();
      return;
    }
    if (a === 'show-more-search') {
      var pg2 = App._searchPage;
      if (pg2 && pg2[d.kind] != null) pg2[d.kind] += (d.kind === 'songs' ? 100 : 20);
      var sres = $('#search-results');
      if (sres) sres.innerHTML = searchResultsHTML(App.searchQ || '');
      return;
    }
    if (a === 'play-selected-singers') {
      var ids = Object.keys(App._selectedSingers || {});
      if (!ids.length) { toast('Select one or more singers first'); return; }
      var songs = App.catalog.songs.filter(function (s) { return App._selectedSingers[s.artistId]; });
      if (!songs.length) { toast('No songs for the selected singers'); return; }
      App._singerSelectMode = false; App._selectedSingers = {};
      App.player.playSong(songs[0], songs);
      toast(ids.length + (ids.length === 1 ? ' singer' : ' singers') + ' — playing ' + songs.length + ' songs');
      return;
    }
    // v1.18: play an artist's songs from the ⋮ menu on the Singers page.
    if (a === 'play-artist') {
      hideSheet();
      // v1.36 (#59): artist.songs are raw arrays [videoId, title, …],
      // not id strings — songById(array) always returned null; and
      // App.play never existed. Play through the player like every
      // other play tap.
      var asongs = App.catalog.artistSongs(d.artist);
      if (!asongs.length) { toast('No songs for this singer.'); return; }
      if (!requireLoginOk()) { App.go('signin'); return; }
      if (!App.player) { toast('Still loading…'); return; }
      App._lastList = asongs;
      App.player.playSong(asongs[0], asongs);
      App.go('nowplaying');
      return;
    }
    if (a === 'remove-from-playlist') {
      // #25: the row sits directly under every song row, where a mis-tap
      // lands — confirm, like deleting a whole playlist.
      if (!window.confirm('Remove this song from the playlist?')) return;
      App.store.removeFromPlaylist(d.pl, d.song); App.syncSoon(); App.render(); return;
    }
    // Stream G: take one listen out of your taste / put it back.
    if (a === 'remove-from-taste') {
      var ex = App.store.get('excludedFromTaste') || {};
      ex[d.song] = true; App.store.set('excludedFromTaste', ex);
      toast('Taken out of your taste — mixes and stats will ignore it'); App.render(); return;
    }
    if (a === 'restore-taste') {
      var ex2 = App.store.get('excludedFromTaste') || {};
      delete ex2[d.song]; App.store.set('excludedFromTaste', ex2);
      toast('Back in your taste'); App.render(); return;
    }
    if (a === 'toggle-private') {
      var pv = !App.store.get('privateSession');
      App.store.set('privateSession', pv);
      hideSheet();
      toast(pv ? 'Private session on — plays are not recorded' : 'Private session off — plays are recorded');
      App.render(); return;
    }
    // Stream G: ban / unban a singer or a song (tasteBans); mixes read it at once.
    if (a === 'taste-ban') {
      var bans = App.store.get('tasteBans') || {};
      bans[d.id] = true; App.store.set('tasteBans', bans);
      toast('Banned — it will not show up in mixes'); App.render(); return;
    }
    if (a === 'taste-unban') {
      var bans2 = App.store.get('tasteBans') || {};
      delete bans2[d.id]; App.store.set('tasteBans', bans2);
      toast('Unbanned'); App.render(); return;
    }
    if (a === 'taste-ban-name') {
      var q = ((document.getElementById('taste-ban-input') || {}).value || '').trim().toLowerCase();
      if (!q) { toast('Type a singer name first'); return; }
      var found = null;
      App.catalog.artists.forEach(function (ar) {
        if (!found && (ar.n || '').toLowerCase().indexOf(q) !== -1) found = ar;
      });
      if (!found) { toast('No singer with that name'); return; }
      var bans3 = App.store.get('tasteBans') || {};
      bans3[found.id] = true; App.store.set('tasteBans', bans3);
      toast(found.n + ' banned from mixes'); App.render(); return;
    }
    if (a === 'taste-clear-bans') {
      if (!window.confirm('Unban everything?')) return;
      App.store.set('tasteBans', {});
      toast('All bans cleared'); App.render(); return;
    }
    // Stream G: share the year recap as text (share sheet when available,
    // otherwise copied so it can be pasted anywhere).
    if (a === 'share-year') {
      var yr = new Date().getFullYear();
      var start = new Date(yr, 0, 1).getTime(), end = new Date(yr + 1, 0, 1).getTime();
      var yhist = (App.store.get('history') || []).filter(function (hh) { return hh && hh.at >= start && hh.at < end; });
      var ys = listenStats(yhist);
      var lines = ['My ' + yr + ' in Jewish Music'];
      lines.push(ys.total + ' songs played • ' + fmtMins(ys.minutes) + ' listened • ' + ys.days + ' days with music');
      if (ys.streak) lines.push('Longest streak: ' + ys.streak + (ys.streak === 1 ? ' day' : ' days'));
      ys.topArtists.slice(0, 3).forEach(function (it, i) {
        var ar = App.catalog.byId[it.key]; lines.push('Top singer #' + (i + 1) + ': ' + (ar ? ar.n : it.key) + ' (' + it.n + ' plays)');
      });
      ys.topSongs.slice(0, 3).forEach(function (it, i) {
        var sg = App.catalog.songById(it.key); lines.push('Top song #' + (i + 1) + ': ' + (sg ? sg.title + ' — ' + sg.artist : it.key));
      });
      var txt = lines.join('\n');
      if (navigator.share) { navigator.share({ title: 'My ' + yr + ' in Jewish Music', text: txt }).catch(function () {}); return; }
      var ta = document.createElement('textarea');
      ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Copied — paste it anywhere'); } catch (e) { toast('Could not copy'); }
      ta.remove(); return;
    }
    if (a === 'sleep-menu') { openSleepMenu(); return; }
    if (a === 'speed-menu') { openSpeedMenu(); return; }
    if (a === 'show-quality') {
      showSheet('<h3 style="margin-bottom:10px">Video quality</h3><div class="sleepopts">' +
        ['auto', '1080p', '720p', '360p', '144p'].map(function (q) {
          return '<button class="' + ((App.store.get('videoQuality') || 'auto') === q ? 'on' : '') + '" data-action="quality" data-q="' + q + '">' + q + '</button>';
        }).join('') + '</div>');
      return;
    }
    if (a === 'fullscreen') {
      // jm-v247: on web the video lives in #yt-holder, not in the box.
      var box = (App.player && !App.player.native && App.player.mode === 'video')
        ? document.getElementById('yt-holder') : $('#np-box');
      if (box) {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (box.requestFullscreen) box.requestFullscreen();
      }
      return;
    }
    if (a === 'np-more') {
      // v1.24: Share + Save file live here now (moved off the title row).
      // jm-v215: speed + sleep timer are NO LONGER here — they are
      // visible buttons on the Now Playing tools row now (his call), so
      // they left the More menu. Everything else stays here.
      var curId = (App.player.current && App.player.current.videoId) || '';
      showSheet('<h3 style="margin-bottom:10px">More</h3>' +
        '<button class="setrow" data-action="toggle-private"><span class="mid"><span class="t">🔒 Private session</span><span class="s">' + (App.store.get('privateSession') ? 'On — this listen is not recorded' : 'Off — plays are recorded') + '</span></span><span class="chev">' + chevSvg() + '</span></button>' +
        // Stream E: voice control lives here (not a 6th tool-row button —
        // six 52px circles wrap and leave ⋮ alone on a second row).
        // Only rendered when SpeechRecognition is supported — never dead.
        (window.JMVoice && window.JMVoice.isSupported() ? '<button class="setrow" data-action="voice-command"><span class="mid"><span class="t">🎤 Voice control</span><span class="s">Say “play”, “pause”, “next” or “play &lt;song&gt;”</span></span><span class="chev">' + chevSvg() + '</span></button>' : '') +
        '<button class="setrow" data-action="share" data-song="' + esc(curId) + '"><span class="mid"><span class="t">↗ Share</span></span></button>' +
        '<button class="setrow" data-action="share-playing"><span class="mid"><span class="t">🔗 Share what’s playing</span></span></button>' +
        '<button class="setrow" data-action="share-card" data-song="' + esc(curId) + '"><span class="mid"><span class="t">▦ Share as card</span></span></button>' +
        '<button class="setrow" data-action="add-to-playlist-pick" data-song="' + esc(curId) + '"><span class="mid"><span class="t">' + playlistAddSvg(18) + ' Add to playlist</span></span></button>' +
        '<button class="setrow" data-action="save-file" data-song="' + esc(curId) + '"><span class="mid"><span class="t">⬇ Save file</span></span></button>' +
        '<button class="setrow" data-action="download"><span class="mid"><span class="t">' + downloadSvg(18) + ' Download for offline</span></span></button>' +
        '<button class="setrow" data-nav="eq"><span class="mid"><span class="t">Audio &amp; Equalizer</span></span><span class="chev">' + chevSvg() + '</span></button>' +
        '<button class="setrow" data-nav="sources"><span class="mid"><span class="t">Stream sources</span></span><span class="chev">' + chevSvg() + '</span></button>');
      return;
    }
    if (a === 'eq-preset') {
      // v1.16: dB tables aligned to the native millibel tables in
      // PlayerManager.presetLevels (Bass Boost 6/3/0/0/1, Vocal
      // -2/0/3/4/2, Concert 2/0/-1/2/4) — the old values showed different
      // numbers on the sliders than what was actually applied.
      var presets = { 'Flat': [0, 0, 0, 0, 0], 'Bass Boost': [6, 3, 0, 0, 1], 'Vocal': [-2, 0, 3, 4, 2], 'Warm': [3, 2, 0, -1, -2], 'Concert': [2, 0, -1, 2, 4] };
      App.store.set('eqPreset', d.p);
      App.store.set('eqBands', presets[d.p] || [0, 0, 0, 0, 0]);
      App.stampSettings(); App.syncSoon();
      App.player._call('setEqPreset', [d.p]);
      App.render(); return;
    }
    if (a === 'signout') {
      if (!window.confirm('Are you sure you want to sign out?')) return;
      // v1.36 (#27): wait for the server sign-out (device row cleanup)
      // before clearing local state and toasting — the old code toasted
      // "Signed out" before the server answered, so a failed cleanup
      // looked like a success.
      App.api.signout().then(function (r) {
        App.store.set('user', null);
        saveNativeSession(null);
        // v1.16: signing out clears the admin's locks for this account —
        // the device goes back to its owner's own settings.
        App.restorePreLockSettings();
        App.store.set('adminLocks', { videos: false, womenVoices: false, downloads: false });
        if (r && r.deviceRowLeft) toast('Signed out — this device could not be removed right now');
        else toast('Signed out');
        App.render();
      });
      return;
    }
    if (a === 'pin-setup') {
      showSheet('<h3 style="margin-bottom:6px">PIN for filters</h3><p style="color:var(--muted);line-height:1.5">A 4-digit PIN. Changing Block videos or Women’s voices will ask for it.</p>' +
        '<label class="fl">New 4-digit PIN</label><input id="pin-new" class="txt" inputmode="numeric" maxlength="4" placeholder="••••">' +
        '<button class="btn block" data-action="pin-save">Save PIN</button>');
      return;
    }
    if (a === 'pin-save') {
      var pin = ($('#pin-new') || {}).value || '';
      if (!/^\d{4}$/.test(pin)) { toast('Enter a 4-digit PIN'); return; }
      App.store.set('pin', pin);
      App.store.set('pinLockVideos', true); App.store.set('pinLockVoices', true);
      hideSheet(); toast('PIN set'); App.render(); return;
    }
    if (a === 'add-lyrics-here') {
      var sLyr = App.player.current;
      if (sLyr) App._lyricsPrefill = sLyr.videoId;
      App.adminTab = 'lyrics';
      App.go('admin');
      return;
    }
    if (a === 'admin-signin-go') {
      // v1.20: sign in from the Admin Panel's own sign-in page. On an
      // admin sign-in the panel opens (the route re-renders, now with the
      // full panel); a non-admin account stays on the sign-in page with a
      // message instead of seeing the panel.
      var su = ($('#si-user') || {}).value || '', sp = ($('#si-pass') || {}).value || '';
      var smsg = $('#si-msg');
      if (!su.trim() || !sp) { if (smsg) smsg.textContent = 'Enter a username and password.'; return; }
      if (!App.api.connected()) { if (smsg) smsg.textContent = 'The sign-in server is not connected yet.'; return; }
      App.api.signin(su.trim(), sp).then(function (r) {
        if (r.error) { if (smsg) smsg.textContent = r.error === 'no-backend' ? 'The sign-in server is not connected yet.' : String(r.error); return; }
        if (r.token) {
          // v1.34 (#5): canonical username + profile id (see bindSignin).
          var cu2 = (r.user && r.user.username) || su.trim();
          App.store.set('user', { username: cu2, token: r.token, refreshToken: r.refreshToken || null, sessionSavedAt: Date.now(), isAdmin: !!(r.user && r.user.isAdmin), locks: (r.user && r.user.locks) || {}, maxDevices: (r.user && r.user.maxDevices) || 0, id: (r.user && r.user.id) || null });
          saveNativeSession(App.store.get('user'));
          App.applyUserLocks();
          if (App.store.get('user').isAdmin) {
            toast('Signed in as ' + su.trim());
            // v1.34 (#10): the admin sign-in did no sync at all — pull,
            // merge and push back like a normal sign-in.
            App.syncAfterSignin();
            App.render();
          } else if (smsg) {
            smsg.textContent = 'This account is not an admin account.';
          }
        } else if (smsg) smsg.textContent = 'Could not sign in — check the username and password.';
      });
      return;
    }
    if (a === 'admin-tab') { App.adminTab = d.tab; App.render(); return; }
    if (a === 'toggle-pw') {
      var inp = document.getElementById(d.target);
      if (!inp) return;
      var showing = inp.type === 'password';
      inp.type = showing ? 'text' : 'password';
      t.innerHTML = eyeSvg(showing);
      t.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
      inp.focus();
      return;
    }
    if (a === 'changepw-go') {
      var np = ($('#cp-new') || {}).value || '', cf = ($('#cp-confirm') || {}).value || '';
      var msg = $('#cp-msg');
      if (!np || np.length < 6) { if (msg) msg.textContent = 'Password must be at least 6 characters.'; return; }
      if (np !== cf) { if (msg) msg.textContent = 'The two passwords do not match.'; return; }
      App.api.changePassword(np).then(function (r) {
        if (r && r.error) { if (msg) msg.textContent = String(r.error); return; }
        toast('Password changed'); App._showChangePw = false; App.go('settings');
      });
      return;
    }
    if (a === 'admin-create-user') {
      var u = ($('#au-user') || {}).value || '', p = ($('#au-pass') || {}).value || '';
      if (!u.trim() || !p) { toast('Enter a username and password'); return; }
      // v1.24: locks + max devices set at create time (blank max = the
      // global default from the Everyone section).
      var defMax = parseInt((App._adminSettings && App._adminSettings['default_max_devices']) || '0', 10) || 0;
      var mdVal = ($('#au-maxdev') || {}).value || '';
      var md = mdVal.trim() === '' ? defMax : (parseInt(mdVal, 10) || 0);
      var locks = {
        videos: !!($('#au-lock-videos') || {}).checked,
        womenVoices: !!($('#au-lock-women') || {}).checked,
        downloads: !!($('#au-lock-downloads') || {}).checked
      };
      App.api.adminCreateUser(u.trim(), p, { locks: locks, maxDevices: md }).then(function (r) {
        if (r && r.error) { toast(r.error === 'Backend not connected yet' ? 'Backend not connected yet' : String(r.error)); return; }
        toast('Account created: ' + u.trim()); App.bindAdmin(true);
      });
      return;
    }
    if (a === 'admin-toggle-disable') {
      // v1.24: disable / enable an account (sign-in refuses disabled ones).
      var usr = (App._adminUsers || []).filter(function (x) { return x.username === d.u; })[0];
      var dis = !(usr && usr.disabled);
      App.api.adminDisableUser(d.u, dis).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        if (usr) usr.disabled = dis;
        toast(d.u + (dis ? ' disabled' : ' enabled')); App.render();
      });
      return;
    }
    if (a === 'admin-delete-user') {
      // v1.24: delete an account — confirm first, it cannot be undone.
      if (!window.confirm('Delete the account "' + d.u + '"? This signs them out everywhere and cannot be undone.')) return;
      App.api.adminDeleteUser(d.u).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        toast('Account deleted: ' + d.u); App.bindAdmin(true);
      });
      return;
    }
    if (a === 'admin-save-default-maxdev') {
      // v1.24: global Default Max Devices for new accounts.
      var inp = $('#adm-default-maxdev');
      var n = inp ? parseInt(inp.value, 10) : NaN;
      if (isNaN(n) || n < 0) { toast('Enter a number (0 = unlimited)'); return; }
      App.api.adminSaveSettings({ default_max_devices: String(n) }).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        App._adminSettings['default_max_devices'] = String(n);
        toast('Default max devices set to ' + (n === 0 ? 'unlimited' : n));
        App.render();
      });
      return;
    }
    if (a === 'admin-allow-add') {
      // jm-v223: add a name to the sign-up allowlist.
      var inp = $('#as-allow-user');
      var name = inp ? inp.value.trim().toLowerCase() : '';
      if (!name) { toast('Enter a username first'); return; }
      App.api._req('POST', '/rest/v1/allowed_users', { username: name }).then(function (r) {
        if (r && r.error) { toast(String(r.error.message || r.error)); return; }
        toast(name + ' can now sign up');
        App._allowedUsers = (App._allowedUsers || []).concat([{ username: name }]);
        App.render();
      });
      return;
    }
    if (a === 'admin-allow-remove') {
      // jm-v223: take a name off the sign-up allowlist. New sign-ups
      // with it stop; accounts that already exist keep working.
      App.api._req('DELETE', '/rest/v1/allowed_users?username=eq.' + encodeURIComponent(d.u)).then(function (r) {
        if (r && r.error) { toast(String(r.error.message || r.error)); return; }
        toast(d.u + ' can no longer sign up');
        App._allowedUsers = (App._allowedUsers || []).filter(function (x) { return x.username !== d.u; });
        App.render();
      });
      return;
    }
    if (a === 'admin-reset-pass') {
      var np = prompt('New password for ' + d.u + ':');
      if (!np) return;
      App.api.adminResetPassword(d.u, np).then(function (r) { toast(r && r.error ? String(r.error) : 'Password reset for ' + d.u); });
      return;
    }
    if (a === 'admin-force-signout') {
      App.api.adminForceSignout(d.u).then(function (r) { toast(r && r.error ? String(r.error) : d.u + ' signed out everywhere'); });
      return;
    }
    if (a === 'admin-toggle-lock') {
      var usr = (App._adminUsers || []).filter(function (x) { return x.username === d.u; })[0];
      if (!usr) return;
      var lk = usr.locks || { videos: false, womenVoices: false, downloads: false };
      lk[d.lock] = !lk[d.lock];
      App.api.adminLocks(d.u, lk).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        usr.locks = lk;
        toast(d.u + ': ' + d.lock + ' ' + (lk[d.lock] ? 'blocked' : 'allowed'));
        App.render();
      });
      return;
    }
    if (a === 'admin-set-maxdev') {
      var inp = document.getElementById('amd-' + d.u);
      var n = inp ? parseInt(inp.value, 10) : NaN;
      if (isNaN(n) || n < 0) { toast('Enter a number (0 = unlimited)'); return; }
      App.api.adminMaxDevices(d.u, n).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        var usr2 = (App._adminUsers || []).filter(function (x) { return x.username === d.u; })[0];
        if (usr2) usr2.maxDevices = n;
        toast(d.u + ': max devices set to ' + (n === 0 ? 'unlimited' : n));
        App.render();
      });
      return;
    }
    if (a === 'admin-add-song') {
      var o = {
        youtubeUrl: ($('#as-url') || {}).value || '', title: ($('#as-title') || {}).value || '',
        artist: ($('#as-artist') || {}).value || '', album: ($('#as-album') || {}).value || '',
        // v1.24 (Task M): flags from the form. Acapella and Sefira are
        // the same thing (no instruments) — one checkbox now, and it
        // sets both flags so anything checking either one sees it.
        voice: ($('#as-voice') || {}).value || 'men',
        year: parseInt((($('#as-year') || {}).value || '').trim(), 10) || 0,
        acapella: !!($('#as-acapella') || {}).checked,
        sefira: !!($('#as-acapella') || {}).checked
      };
      if (!o.youtubeUrl) { toast('Add a YouTube link'); return; }
      // v1.21: if the title is still empty (lookup in flight or failed),
      // fetch the video info first so the song is added with its real title.
      var doAdd = function (song) {
        App.api.adminAddSong(song).then(function (r) {
          if (r && r.error) { toast(r.error === 'no-backend' ? 'Backend not connected yet — saved locally for now' : String(r.error)); return; }
          // The flags have no server columns yet — keep them on this
          // device per videoId until a migration adds them (see api.js).
          if (r && r.flags && r.videoId) {
            var flags = App.store.get('songFlags') || {};
            flags[r.videoId] = r.flags;
            App.store.set('songFlags', flags);
          }
          toast('Song added — everyone sees it');
        });
      };
      if (!o.title) {
        var m2 = o.youtubeUrl.match(/[?&]v=([\w-]{6,})|youtu\.be\/([\w-]{6,})/);
        var vid2 = m2 ? (m2[1] || m2[2]) : '';
        if (!vid2) { toast('Add a YouTube link and a title'); return; }
        toast('Looking up the song…');
        App.api.videoInfo(vid2).then(function (r) {
          if (r && r.ok && r.video) {
            o.title = r.video.title || 'Untitled';
            if (!o.artist) o.artist = r.video.channel || '';
            var tEl = $('#as-title'); if (tEl) tEl.value = o.title;
            var aEl = $('#as-artist'); if (aEl && !aEl.value) aEl.value = o.artist;
          }
          if (!o.title) { toast('Add a YouTube link and a title'); return; }
          doAdd(o);
        });
        return;
      }
      doAdd(o);
      return;
    }
    if (a === 'admin-hide-song') {
      var vid = ($('#as-hide-song') || {}).value || '';
      if (!vid.trim()) { toast('Enter a video ID'); return; }
      App.store.data.hiddenSongs[vid.trim()] = true; App.store.save();
      App.api.adminHideSong(vid.trim(), true).then(function () {});
      toast('Song hidden globally'); App.render(); return;
    }
    if (a === 'admin-hide-artist') {
      var aid = ($('#as-hide-artist') || {}).value || '';
      if (!aid.trim()) { toast('Enter a singer name'); return; }
      // v1.16: lowercase the key — isHiddenSinger() lowercases before
      // lookup, so the old mixed-case key never matched and the hide
      // silently did nothing on this device.
      App.store.data.hiddenArtists[aid.trim().toLowerCase()] = true; App.store.save();
      App.api.adminHideArtist(aid.trim(), true).then(function () {});
      toast('Singer hidden globally'); App.render(); return;
    }
    if (a === 'admin-unhide-song') {
      // v1.24 (Task M): unhide a song (hide-only before).
      var uvid = ($('#as-unhide-song') || {}).value || '';
      if (!uvid.trim()) { toast('Enter a video ID'); return; }
      delete App.store.data.hiddenSongs[uvid.trim()]; App.store.save();
      App.api.adminHideSong(uvid.trim(), false).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        toast('Song unhidden globally'); App.render();
      });
      return;
    }
    if (a === 'admin-unhide-artist') {
      // v1.24 (Task M): unhide a singer (hide-only before).
      var uaid = ($('#as-unhide-artist') || {}).value || '';
      if (!uaid.trim()) { toast('Enter a singer name'); return; }
      delete App.store.data.hiddenArtists[uaid.trim().toLowerCase()]; App.store.save();
      App.api.adminHideArtist(uaid.trim(), false).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        toast('Singer unhidden globally'); App.render();
      });
      return;
    }
    if (a === 'admin-save-lyrics') {
      var vid2 = ($('#al-vid') || {}).value || '', txt = ($('#al-text') || {}).value || '';
      if (!vid2.trim()) { toast('Enter a video ID'); return; }
      // v1.24 (Task M): a blank lyrics field REMOVES the admin override
      // (the old code rejected blank). The song then falls back to the
      // bundled / lrclib lyrics, and the override no longer wins first.
      if (!txt.trim()) {
        delete App.catalog.lyrics[vid2.trim()];
        if (App.catalog.adminLyrics) delete App.catalog.adminLyrics[vid2.trim()];
        delete App.lyricsCache[vid2.trim()];
        App.api.adminDeleteLyrics(vid2.trim()).then(function (r) {
          toast(r && r.error ? String(r.error) : 'Lyrics override removed');
        });
        return;
      }
      App.catalog.lyrics[vid2.trim()] = txt;
      App.catalog.adminLyrics = App.catalog.adminLyrics || {};
      App.catalog.adminLyrics[vid2.trim()] = txt;
      delete App.lyricsCache[vid2.trim()];
      App.api.adminSaveLyrics(vid2.trim(), txt).then(function (r) { toast(r && r.error ? (r.error === 'no-backend' ? 'Saved on this device for now' : String(r.error)) : 'Lyrics saved'); });
      return;
    }
    if (a === 'admin-save-banner') {
      var b = ($('#ab-text') || {}).value || '';
      App.store.set('banner', b);
      App.api.adminBanner(b).then(function () {});
      // jm-v182: a new banner is also a notification, so it shows up
      // in everyone's bell inbox (receive-only — nobody sends from it).
      if (b.trim()) App.api.postNotification('Announcement', b.trim()).then(function () {});
      toast(b ? 'Banner saved — everyone sees it on Home' : 'Banner cleared'); return;
    }
    if (a === 'admin-clear-banner') {
      App.store.set('banner', '');
      App.api.adminBanner('').then(function () {});
      toast('Banner cleared'); App.render(); return;
    }
    if (a === 'admin-save-curated') {
      var name = ($('#ac-name') || {}).value || '';
      var desc = ($('#ac-desc') || {}).value || '';
      var songs = (($('#ac-songs') || {}).value || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      if (!name.trim() || !songs.length) { toast('Enter a name and at least one song'); return; }
      var cur = App.store.get('curated') || [];
      cur.push({ id: 'cur_' + Date.now().toString(36), name: name.trim(), description: desc.trim(), songs: songs });
      App.store.set('curated', cur);
      App.api.adminSaveCurated({ name: name.trim(), description: desc.trim(), songs: songs }).then(function () {});
      toast('Curated playlist added'); App.render(); return;
    }
    if (a === 'admin-delete-curated') {
      // v1.24 (Task M): delete a curated playlist — confirm first.
      if (!window.confirm('Delete this curated playlist? It disappears from everyone’s Home.')) return;
      var cur2 = (App.store.get('curated') || []).filter(function (p) { return p.id !== d.id; });
      App.store.set('curated', cur2);
      App.api.adminDeleteCurated(d.id).then(function (r) {
        if (r && r.error) { toast(String(r.error)); return; }
        toast('Curated playlist deleted'); App.render();
      });
      return;
    }
    if (a === 'admin-load-activity') {
      var f = ($('#aa-filter') || {}).value || '', q = ($('#aa-q') || {}).value || '';
      App.api.adminActivity(f, q).then(function (r) {
        if (r && r.error) { toast(r.error === 'no-backend' ? 'Backend not connected yet' : String(r.error)); return; }
        App._adminActivity = Array.isArray(r) ? r : (r.items || []);
        App.render();
      });
      return;
    }
  });

  /* ---------- check for new songs (v1.16) ----------
     The old Settings button called searchNewSongs('','') and dropped the
     results. Now it pulls YouTube Music for the user's top artists from
     play history (fallback: the artists with the most songs), one artist
     at a time, and shows what it found in a sheet — each result plays,
     and is added to the in-memory catalog so Search finds it this
     session. On the web the pull is native-only, so the shim's error is
     shown instead. */
  App.checkNewSongs = function () {
    var c = App.catalog, st = App.store;
    var counts = {};
    (st.get('history') || []).forEach(function (h) {
      var s = c.songById(h.videoId); if (!s) return;
      counts[s.artist] = (counts[s.artist] || 0) + 1;
    });
    var artists = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 3);
    if (!artists.length) {
      artists = c.artists.slice().sort(function (a, b) { return (b.songs || []).length - (a.songs || []).length; }).slice(0, 3).map(function (a) { return a.n; });
    }
    if (!artists.length) { toast('No artists to check'); return; }
    App._newSongs = { artists: artists, idx: 0, results: [] };
    toast('Checking ' + artists[0] + ' for new songs…');
    var res = App.player._call('searchNewSongs', [artists[0], '']);
    if (res && typeof res.then === 'function') {
      res.then(function (r) { if (r && r.error) toast(r.error); });
    }
  };

  App.onNewSongsResult = function (ev) {
    var ns = App._newSongs;
    if (!ns) return;
    (ev.results || []).forEach(function (r) {
      if (!r || !r.videoId || (r.title || '').indexOf('ERROR:') === 0) return;
      if (ns.results.some(function (x) { return x.videoId === r.videoId; })) return;
      if (App.catalog.songById(r.videoId)) return; // already in the catalog
      ns.results.push(r);
    });
    ns.idx++;
    if (ns.idx < ns.artists.length) {
      toast('Checking ' + ns.artists[ns.idx] + ' for new songs…');
      App.player._call('searchNewSongs', [ns.artists[ns.idx], '']);
      return;
    }
    App._newSongs = null;
    if (!ns.results.length) { toast('No new songs found'); return; }
    App.catalog.addOverlaySongs(ns.results.map(function (r) {
      return { videoId: r.videoId, title: r.title, singer: r.artist, album: '', kind: 'song' };
    }));
    var rows = ns.results.map(function (r) {
      return '<button class="setrow" data-play="' + esc(r.videoId) + '"><img src="' + esc(thumbSmallUrl(r.thumb || ('https://i.ytimg.com/vi/' + r.videoId + '/mqdefault.jpg'))) + '" style="width:52px;height:52px;border-radius:10px;object-fit:cover"><span class="mid"><span class="t">' + esc(r.title) + '</span><span class="s">' + esc(r.artist || '') + '</span></span><span class="chev">' + chevSvg() + '</span></button>';
    }).join('');
    showSheet('<h3 style="margin-bottom:6px">New songs found (' + ns.results.length + ')</h3><p style="color:var(--muted);margin-bottom:12px">From YouTube — tap one to play it.</p>' + rows);
  };

  /* ---------- settings changes (toggles / selects / ranges) ---------- */
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.matches('[data-setting]')) {
      var key = el.dataset.setting;
      var checked = el.checked;
      if (key === 'voiceFilterToggle') {
        // v1.16: admin lock + PIN gate. The old code returned early here,
        // so the PIN gate below never ran for women's voices at all.
        var alW = App.store.get('adminLocks') || {};
        if (alW.womenVoices) { el.checked = !checked; toast('Women’s voices are locked by the admin for your account'); return; }
        if (App.store.get('pinLockVoices') && App.store.get('pin')) {
          askPin(function (ok) {
            if (!ok) { el.checked = !checked; toast('Wrong PIN'); return; }
            applyVoiceFilterToggle(checked);
          });
          el.checked = !checked; // revert until PIN confirms
          return;
        }
        applyVoiceFilterToggle(checked);
        return;
      }
      if (key.indexOf('src:') === 0) {
        var id = key.slice(4);
        if (id === 'WEB_CREATOR') { el.checked = false; toast('WEB_CREATOR needs a YouTube sign-in — not available'); return; }
        var src = App.store.get('streamSources'); src[id] = checked;
        App.store.set('streamSources', src);
        App.player._call('setStreamSource', [id, checked]);
        toast(id + (checked ? ' on' : ' off'));
        return;
      }
      // PIN-gated filters.
      var st = App.store;
      // v1.16: admin lock — a filter the admin forced on cannot be
      // switched off from this device.
      var al = st.get('adminLocks') || {};
      if (key === 'blockVideos' && al.videos) { el.checked = !checked; toast('Videos are locked by the admin for your account'); return; }
      if ((key === 'blockVideos' && st.get('pinLockVideos') && st.get('pin')) ||
          (key === 'voiceFilter' && st.get('pinLockVoices') && st.get('pin'))) {
        askPin(function (ok) {
          if (!ok) { el.checked = !checked; toast('Wrong PIN'); return; }
          applySetting(key, checked);
        });
        el.checked = !checked; // revert until PIN confirms
        return;
      }
      applySetting(key, checked);
      return;
    }
    if (el.matches('[data-setting-select]')) {
      var k = el.dataset.settingSelect, v = el.value;
      if (k === 'playbackSpeed' || k === 'crossfade') v = parseFloat(v);
      App.store.set(k, v);
      if (k === 'playbackSpeed') App.player.setSpeed(v);
      if (k === 'crossfade') App.player._call('setCrossfade', [v]);
      if (k === 'videoQuality') App.player.setVideoQuality(v);
      if (k === 'audioQualityWifi' || k === 'audioQualityMobile') App.player._pushSettings();
      if (k === 'downloadQuality' && window.JM && typeof window.JM.setDownloadQuality === 'function') {
        try { window.JM.setDownloadQuality(v); } catch (e) {}
      }
      App.player._pushSettings();
      var selLabel = { playbackSpeed: 'Playback Speed', crossfade: 'Crossfade',
        videoQuality: 'Video quality', audioQualityWifi: 'Audio quality (Wi-Fi)',
        audioQualityMobile: 'Audio quality (Mobile)',
        headsetDoubleTap: 'Double-tap headset button', headsetTripleTap: 'Triple-tap headset button',
        downloadQuality: 'Download quality' }[k] || k;
      var selVal = (k === 'playbackSpeed') ? (v + '×') : (k === 'crossfade' ? (v === 0 ? 'Off' : v + 's') : el.options[el.selectedIndex].textContent);
      toast(selLabel + ': ' + selVal);
      return;
    }
    if (el.matches('[data-setting-range]')) {
      var k2 = el.dataset.settingRange;
      App.store.set(k2, parseFloat(el.value));
      if (k2 === 'balance') App.player._call('setBalance', [parseFloat(el.value)]);
      toast('Left / Right balance: ' + el.value);
      return;
    }
    if (el.id === 'import-file' && el.files && el.files[0]) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var n = App.store.importPlaylists(reader.result);
          toast('Imported ' + n + ' playlists'); App.render();
        } catch (err) { toast('That file could not be imported'); }
      };
      reader.readAsText(el.files[0]);
      return;
    }
    if (el.id === 'import-m3u' && el.files && el.files[0]) {
      // .m3u playlist file: load its lines into the textarea and match
      // them right away (URLs match by videoId, #EXTINF lines are skipped).
      var reader2 = new FileReader();
      reader2.onload = function () {
        var txt = String(reader2.result || '');
        var ta = $('#import-lines');
        if (ta) ta.value = txt;
        runImportMatch(txt.split('\n'));
        toast('Playlist file loaded');
      };
      reader2.readAsText(el.files[0]);
      return;
    }
    if (el.id === 'np-seek') {
      var seekSec = parseFloat(el.value) || 0;
      if (!castSeek(seekSec)) App.player.seekTo(seekSec);
      return;
    }
    if (el.id === 'audd-token') {
      App.store.set('auddToken', el.value.trim());
      toast(el.value.trim() ? 'Song recognition token saved' : 'Song recognition token cleared');
      return;
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'np-seek') {
      var seek = e.target;
      seek.style.setProperty('--fill', ((seek.value / Math.max(1, seek.max)) * 100) + '%');
      var pos = $('#np-pos'); if (pos) pos.textContent = fmtDur(parseFloat(seek.value) || 0);
    }
    // v1.21: Admin Add Song — paste a YouTube link and the title + singer
    // fill themselves in. The video info comes from the server (Edge
    // Function 'youtube'); the singer is matched to a catalog artist by
    // channel name. The admin can still edit either field by hand.
    if (e.target && e.target.id === 'as-url') {
      var urlVal = (e.target.value || '').trim();
      var m = urlVal.match(/[?&]v=([\w-]{6,})|youtu\.be\/([\w-]{6,})/);
      var vid = m ? (m[1] || m[2]) : '';
      if (!vid || vid === window.__asLastVid) return;
      window.__asLastVid = vid;
      var titleEl = $('#as-title'), artistEl = $('#as-artist');
      if (titleEl) titleEl.placeholder = 'Looking up the song…';
      App.api.videoInfo(vid).then(function (r) {
        if (!r || !r.ok || !r.video) {
          if (titleEl) titleEl.placeholder = 'Song title';
          return;
        }
        if (titleEl && !titleEl.value) titleEl.value = r.video.title || '';
        if (titleEl) titleEl.placeholder = 'Song title';
        var ch = r.video.channel || '';
        if (artistEl && !artistEl.value && ch) {
          var norm = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); };
          var chNorm = norm(ch);
          var match = null;
          (App.catalog.artists || []).forEach(function (a) {
            if (match) return;
            var aNorm = norm(a.n);
            if (aNorm && (aNorm === chNorm || aNorm.indexOf(chNorm) === 0 || chNorm.indexOf(aNorm) === 0)) match = a;
          });
          if (match) artistEl.value = match.n;
          else artistEl.value = ch;
          artistEl.placeholder = match ? match.n : ch;
        }
      });
    }
  });

  function applyVoiceFilterToggle(checked) {
    App.store.set('voiceFilter', checked ? 'all' : 'hide-women');
    App.stampSettings();
    App.player._pushSettings();
    toast(checked ? 'Women’s voices shown' : 'Women’s voices hidden');
    App.render();
  }

  // Human-readable names for setting toasts (fix: every setting shows a
  // little white toast when changed, like Women's voices does).
  var SETTING_LABELS = {
    autoQueue: 'Auto-Queue Similar Songs', autoplay: 'Keep playing (autoplay)', dataSaver: 'Data Saver Mode',
    keepAwake: 'Keep Screen Awake', volumeLeveling: 'Volume leveling',
    gapless: 'Gapless playback', monoAudio: 'Mono audio',
    autoPauseDisconnect: 'Auto-pause on disconnect',
    acapellaOnly: 'Acapella Only', autoSefira: 'Sefirat HaOmer & Three Weeks mode', blockVideos: 'Block Videos',
    offlineOnly: 'Offline-only mode', wifiOnlyDownloads: 'Wi-Fi-only downloads',
    requireLogin: 'Require Login', eqEnabled: 'Equalizer',
    pinLockVoices: "Women's voices PIN lock", pinLockVideos: 'Block Videos PIN lock',
    privateSession: 'Private session', timeOfDayHome: 'Home changes with time of day'
  };
  function settingToast(key, valueText) {
    toast((SETTING_LABELS[key] || key) + ': ' + valueText);
  }
  function applySetting(key, checked) {
    App.store.set(key, checked);
    if (key === 'blockVideos') App.stampSettings();
    // Stream C: autoplay and autoQueue are the same switch in two keys —
    // autoQueue is what the native player reads, autoplay is what the
    // web/PC player reads. Keep them in sync whichever one was tapped
    // (Settings row or the Up Next toggle).
    if (key === 'autoplay' || key === 'autoQueue') {
      App.store.set('autoplay', checked);
      App.store.set('autoQueue', checked);
    }
    App.player._pushSettings();
    settingToast(key, checked ? 'on' : 'off');
    if (key === 'blockVideos' && checked) App.homeTab = 'music';
    if (key === 'offlineOnly' || key === 'blockVideos') App.render();
    // v1.16: Acapella Only actually filters now (catalog flag + re-render).
    // It used to be stored and pushed to native, where nothing read it.
    // jm-v204: the flag is the EFFECTIVE value — the manual switch, or
    // the automatic Sefira / Three Weeks mode when those dates are on.
    if (key === 'acapellaOnly' || key === 'noAcapella' || key === 'autoSefira') {
      // jm-v227: Acapella Only and No Acapella are opposites — turning
      // one on turns the other off. Both off shows everything.
      if (key === 'acapellaOnly' && checked) { App.store.data.noAcapella = false; }
      if (key === 'noAcapella' && checked) { App.store.data.acapellaOnly = false; }
      App.catalog.acapellaOnly = App.store.acapellaEffective(); App.catalog.noAcapella = App.store.noAcapellaEffective();
      App.render();
    }
    // The Require Login toggle is the admin's global setting — sync it to the backend.
    if (key === 'requireLogin' && App.api.connected() && App.store.get('user') && App.store.get('user').isAdmin) {
      App.api.adminSaveSettings({ require_login: checked ? 'true' : 'false' }).then(function () {});
    }
    App.syncSoon();
  }

  function askPin(done) {
    showSheet('<h3 style="margin-bottom:6px">Enter PIN</h3><p style="color:var(--muted)">Changing this filter needs the PIN.</p>' +
      '<label class="fl">4-digit PIN</label><input id="pin-check" class="txt" inputmode="numeric" maxlength="4" placeholder="••••">' +
      '<button class="btn block" id="pin-ok">OK</button>');
    var ok = $('#pin-ok');
    if (ok) ok.addEventListener('click', function () {
      var v = ($('#pin-check') || {}).value || '';
      hideSheet();
      done(v === App.store.get('pin'));
    });
  }

  // v1.24 (Task H): union-merge on sign-in sync, ported from Tab's
  // mergeSyncData — instead of the old wholesale overwrite (which wiped
  // local favorites/playlists that were not on the server yet):
  //   favorites = UNION of local + server (object map, keys merged),
  //     minus anything in the favoritesRemoved tombstones (#14)
  //   playlists = MERGED BY ID, songs unioned within an id (#6: server
  //     order first, then local-only songs — local additions survive)
  //   history   = UNION by videoId, newest entry wins, capped at 500 (#12)
  //   queue     = UNION by videoId, server order first, capped at 200
  //   settings  = applied only when the server copy is newer (#13)
  //   taste/hidden/downloads/prefs = union-merged (#11)
  App.mergeSyncData = function (sd) {
    if (!sd || typeof sd !== 'object') return;
    var st = App.store;
    // #14: unfavorite tombstones — union the removed sets first, then
    // merge favorites and delete anything tombstoned, so a song
    // unfavorited on one device does not resurrect on the next sync.
    if (sd.favoritesRemoved && typeof sd.favoritesRemoved === 'object') {
      var removed = st.get('favoritesRemoved') || {};
      Object.keys(sd.favoritesRemoved).forEach(function (k) { removed[k] = true; });
      st.set('favoritesRemoved', removed);
    }
    if (sd.favorites && typeof sd.favorites === 'object') {
      var favs = st.get('favorites') || {};
      var rem = st.get('favoritesRemoved') || {};
      Object.keys(sd.favorites).forEach(function (k) { if (!rem[k]) favs[k] = true; });
      Object.keys(rem).forEach(function (k) { delete favs[k]; });
      st.set('favorites', favs);
    }
    if (Array.isArray(sd.playlists)) {
      var byId = {};
      (st.get('playlists') || []).forEach(function (p) { if (p && p.id) byId[p.id] = p; });
      sd.playlists.forEach(function (sp) {
        if (!sp || !sp.id) return;
        var lp = byId[sp.id];
        if (lp && Array.isArray(lp.songs) && Array.isArray(sp.songs)) {
          // Same playlist on both sides: union the SONGS (server order
          // first, then local-only songs) instead of replacing the whole
          // playlist with the server copy.
          var seen = {}, songs = [];
          sp.songs.concat(lp.songs).forEach(function (id) {
            var vid = (id && id.videoId) || id;
            if (!vid || seen[vid]) return;
            seen[vid] = true; songs.push(vid);
          });
          byId[sp.id] = { id: sp.id, name: sp.name || lp.name, songs: songs, created: sp.created || lp.created };
        } else {
          byId[sp.id] = sp;
        }
      });
      st.set('playlists', Object.keys(byId).map(function (k) { return byId[k]; }));
    }
    if (Array.isArray(sd.history)) {
      // #12: cap 500 (matches recordPlay) and keep the NEWEST entry per
      // videoId — the old code kept the server's entry even when the
      // local one was newer, and truncated 500 plays down to 300.
      var hById = {};
      sd.history.concat(st.get('history') || []).forEach(function (h) {
        var id = (h && h.videoId) || h;
        if (!id) return;
        var e = typeof h === 'string' ? { videoId: h, at: 0, finished: false } : h;
        var prev = hById[id];
        if (!prev || (e.at || 0) > (prev.at || 0)) hById[id] = e;
      });
      var merged = Object.keys(hById).map(function (k) { return hById[k]; });
      merged.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      st.set('history', merged.slice(0, 500));
    }
    // Stream H: the Up Next queue (store key `queue`, owned by Stream C)
    // merges like history — UNION by videoId. Server order first (the
    // server doc is the most recently pushed state), then local-only
    // items in local order, capped at 200. Entries are stored as plain
    // videoIds; an object entry is normalized to its videoId. A missing
    // or empty server queue is a no-op — it never wipes the local one.
    if (Array.isArray(sd.queue)) {
      var qSeen = {}, qMerged = [];
      sd.queue.concat(st.get('queue') || []).forEach(function (q) {
        var id = (q && q.videoId) || q;
        if (!id || qSeen[id]) return;
        qSeen[id] = true;
        qMerged.push(id);
      });
      st.set('queue', qMerged.slice(0, 200));
    }
    // #11: the rest of the library — taste data, hidden lists, downloads
    // and the other preferences. Maps union (server keys first, local
    // keys win on a conflict); recent searches union, newest first.
    function mergeMap(key) {
      if (sd[key] && typeof sd[key] === 'object' && !Array.isArray(sd[key])) {
        var m = {};
        Object.keys(sd[key]).forEach(function (k) { m[k] = sd[key][k]; });
        var local = st.get(key) || {};
        Object.keys(local).forEach(function (k) { m[k] = local[k]; });
        st.set(key, m);
      }
    }
    ['songRatings', 'tasteBans', 'excludedFromTaste', 'hiddenSongs', 'hiddenArtists', 'downloads', 'songFlags'].forEach(mergeMap);
    if (Array.isArray(sd.recentSearches)) {
      var rSeen = {}, rMerged = [];
      sd.recentSearches.concat(st.get('recentSearches') || []).forEach(function (q) {
        if (!q || rSeen[q]) return;
        rSeen[q] = true; rMerged.push(q);
      });
      st.set('recentSearches', cleanRecentSearches(rMerged));
    }
    // Scalars: adopt the server value when present. The PIN is the
    // exception — only adopt it when this device has none, so a server
    // PIN can never lock the user out of their own device.
    if (typeof sd.pin === 'string' && sd.pin && !st.get('pin')) st.set('pin', sd.pin);
    if (typeof sd.privateSession === 'boolean') st.set('privateSession', sd.privateSession);
    if (typeof sd.listSort === 'string' && sd.listSort) st.set('listSort', sd.listSort);
    if (typeof sd.listLayout === 'string' && sd.listLayout) st.set('listLayout', sd.listLayout);
    if (typeof sd.playbackSpeed === 'number' && isFinite(sd.playbackSpeed)) st.set('playbackSpeed', sd.playbackSpeed);
    if (Array.isArray(sd.eqBands) && sd.eqBands.length === 5) st.set('eqBands', sd.eqBands);
    if (sd.settings && typeof sd.settings === 'object') {
      // #13: server settings only win when the server copy is NEWER.
      // A local change stamps settingsUpdatedAt; without the gate, a
      // stale server doc overwrote newer local choices on every merge.
      // A local timestamp of 0 means this device never changed a synced
      // setting, so the server values are adopted (fresh-device restore).
      var sv = sd.settings;
      var serverTs = sv.settingsUpdatedAt || 0;
      var localTs = st.get('settingsUpdatedAt') || 0;
      if (serverTs > localTs || localTs === 0) {
        if (sv.voiceFilter) st.set('voiceFilter', sv.voiceFilter);
        if (typeof sv.blockVideos === 'boolean') st.set('blockVideos', sv.blockVideos);
        if (sv.eqPreset) st.set('eqPreset', sv.eqPreset);
        if (sv.theme) App.setTheme(sv.theme);
        if (serverTs) st.set('settingsUpdatedAt', serverTs);
      }
    }
    st.save();
    if (App.player) App.player._pushSettings();
  };

  // Boot sync gate (#1): after an update the app can open on a NEW
  // origin with an EMPTY local store. No push may fire until the server
  // doc has been pulled and merged — otherwise a push overwrites the
  // server copy of the library with a near-empty doc. Fail closed: if
  // the pull fails, pushes stay blocked until a pull succeeds (a later
  // change re-attempts it, or the user runs a manual Sync).
  App._bootSyncDone = false;
  App._bootSyncing = null;
  App._bootSyncLastFail = 0;
  App._syncDirty = false;   // a change is waiting to be pushed
  App._syncRetries = 0;     // retries used in the current push episode
  App.bootSync = function () {
    if (!App.api.connected() || !App.store.get('user')) return Promise.resolve(false);
    if (App._bootSyncDone) return Promise.resolve(true);
    if (App._bootSyncing) return App._bootSyncing;
    // Don't hammer a dead network: one attempt per 15s at most.
    if (Date.now() - (App._bootSyncLastFail || 0) < 15000) return Promise.resolve(false);
    App._bootSyncing = App.api.syncGet().then(function (sd) {
      App._bootSyncing = null;
      if (!sd || sd.error) { App._bootSyncLastFail = Date.now(); return false; }
      App.mergeSyncData(sd);
      App._bootSyncDone = true;
      // Push the merged state: it is the union of server + local, so it
      // cannot clobber, and it uploads local-only changes from a previous
      // session (killed before its push) plus any change made while the
      // boot sync was pending.
      App._syncDirty = false;
      App.api.syncPush().then(function (r) {
        if (r && r.error) App._syncDirty = true;
      }).catch(function () { App._syncDirty = true; });
      return true;
    }, function () { App._bootSyncing = null; App._bootSyncLastFail = Date.now(); return false; });
    return App._bootSyncing;
  };

  // Pull + union-merge + push back after a sign-in (#10). The push only
  // runs after a successful pull — never push an unmerged local store.
  App.syncAfterSignin = function () {
    return App.api.syncGet().then(function (s) {
      if (!s || s.error) { App._syncDirty = true; return; }
      App.mergeSyncData(s);
      App._bootSyncDone = true;
      return App.api.syncPush();
    }).then(function (r) {
      if (r && r.error) App._syncDirty = true; else App._syncDirty = false;
    }).catch(function () { App._syncDirty = true; });
  };

  App.syncSoon = function () {
    if (!App.api.connected() || !App.store.get('user')) return;
    App._syncDirty = true;
    App._syncRetries = 0; // a new change starts a fresh retry episode
    clearTimeout(App._syncRetryT);
    // #1: never push before the boot sync pulled the server doc.
    if (!App._bootSyncDone) { App.bootSync(); return; }
    clearTimeout(App._syncT);
    App._syncT = setTimeout(function () { App._syncPushNow(); }, 1500);
  };

  App._syncPushNow = function () {
    if (!App.api.connected() || !App.store.get('user') || !App._bootSyncDone) return;
    App.api.syncPush().then(function (r) {
      if (r && r.error) return App._syncPushFailed(r.error);
      // #9: the push went through but history/queue had to be trimmed to
      // fit the 512 KB cap — say so instead of silently dropping them.
      if (r && r.dropped) toast('Synced — some ' + r.dropped + ' was not uploaded');
      App._syncDirty = false; App._syncRetries = 0;
    }).catch(function () { App._syncPushFailed(); });
  };
  App._syncPushFailed = function (err) {
    App._syncDirty = true;
    // #9: a library too large to upload will fail again on retry — say
    // so once instead of promising a retry that cannot succeed.
    if (err === 'Sync library too large to upload') { toast(err); return; }
    // One retry with backoff; after that the dirty flag keeps the change
    // until the next push attempt (a new change or a manual Sync).
    if ((App._syncRetries || 0) < 1) {
      App._syncRetries = (App._syncRetries || 0) + 1;
      toast('Sync failed — will retry');
      clearTimeout(App._syncRetryT);
      App._syncRetryT = setTimeout(function () { App._syncPushNow(); }, 15000);
    }
  };

  /* ---------- floating pill mini-player ---------- */
  App.updateMiniPlayer = function () {
    var pill = $('#minipill');
    var p = App.player;
    if (!p || !p.current) { pill.classList.add('hidden'); return; }
    if (App.route === 'nowplaying') { pill.classList.add('hidden'); return; }
    pill.classList.remove('hidden');
    var song = p.current;
    var frac = p.duration > 0 ? Math.min(1, (p.position || 0) / p.duration) : 0;
    var C = 2 * Math.PI * 24;
    $('#mp-cover').src = thumb(song);
    $('#mp-title').textContent = song.title || '';
    $('#mp-artist').textContent = song.artist || '';
    $('#mp-ring').style.strokeDashoffset = String(C * (1 - frac));
    var heart = $('#mp-heart');
    heart.innerHTML = heartSvg(App.store.isFav(song.videoId), 22);
    heart.classList.toggle('on', App.store.isFav(song.videoId));
  };

  function bindMiniPlayer() {
    var pill = $('#minipill');
    var startX = 0, startY = 0, dx = 0;
    pill.addEventListener('touchstart', function (e) { startX = e.touches[0].clientX; startY = e.touches[0].clientY; dx = 0; }, { passive: true });
    pill.addEventListener('touchmove', function (e) {
      dx = e.touches[0].clientX - startX;
      if (Math.abs(dx) > 10) pill.style.transform = 'translateX(' + dx + 'px)';
    }, { passive: true });
    pill.addEventListener('touchend', function () {
      pill.style.transform = '';
      if (Math.abs(dx) > 80) {
        // Swipe away stops the music and dismisses the pill.
        App.player.stop();
        pill.classList.add('dismiss');
        setTimeout(function () { pill.classList.remove('dismiss'); App.updateMiniPlayer(); }, 250);
        toast('Music stopped');
      }
    });
    pill.addEventListener('click', function (e) {
      if (e.target.closest('#mp-heart')) {
        var on = App.store.toggleFav(App.player.current.videoId);
        App.updateMiniPlayer();
        toast(on ? 'Added to Favorites' : 'Removed from Favorites');
        return;
      }
      if (e.target.closest('#mp-person')) {
        // v1.16: guard — a current track with no artistId used to open
        // "singer/undefined".
        if (App.player.current && App.player.current.artistId) App.go('singer/' + encodeURIComponent(App.player.current.artistId));
        return;
      }
      App.go('nowplaying');
    });
  }

  /* ---------- boot ---------- */
  App.boot = function () {
    if (App.started) return;
    App.started = true;
    App.store = new window.JMStore();
    applyTheme(App.store.get('theme') || 'gold');
    App.api = new window.JMAPI(App.store);
    // v1.34 (#1): pull the server doc before any push can fire — on a
    // fresh origin the local store is empty and an early push would
    // overwrite the server copy of the library.
    App.bootSync();
    // v1.36 (#27): retry a device-row delete that failed at sign-out.
    App.api._flushPendingDeviceCleanup().catch(function () {});
    // v1.36 (#33): validate a restored session — renew the access
    // token if it expired. A failed renewal NEVER signs the user out
    // (see api.js): a stale refresh token can just mean another origin
    // refreshed first, and clearing on a normal morning open signed
    // him out (2026-12-02). The user stays signed in; the next API
    // call retries the refresh on demand.
    if (App.store.get('user')) {
      App.api.validateSession().catch(function () {});
    }
    // v1.34 (#7): flush a pending sync push when the app is hidden or
    // paused, so a change is not left unpushed just because the user
    // switched away. Best-effort on pagehide (the fetch may not finish).
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && App._syncDirty) { clearTimeout(App._syncT); App._syncPushNow(); }
    });
    window.addEventListener('pagehide', function () {
      if (App._syncDirty) { try { App._syncPushNow(); } catch (e) {} }
    });
    App.catalog = new window.JMCatalog();
    bindMiniPlayer();
    $('#backbtn').addEventListener('click', function () { App.back(); });
    var bd = $('#drawer-backdrop');
    if (bd) bd.addEventListener('click', hideDrawer);
    // v1.18: back-to-top — show once scrolled down, tap to jump to top.
    var toTop = $('#totop');
    if (toTop) toTop.addEventListener('click', function () {
      var main = $('#screen');
      if (!main) return;
      // v1.18: smooth scroll; fall back to an instant jump where
      // scrollTo is not available (jsdom / older WebViews).
      if (typeof main.scrollTo === 'function') main.scrollTo({ top: 0, behavior: 'smooth' });
      else main.scrollTop = 0;
    });
    // jm-v206: settle the scroll so a section heading never stops half-cut
    // under the tall sticky header (his video: only "YOU" of "Good evening
    // — Smart Mixes For You" showed). Runs after scrolling stops
    // (debounced); if a .sec-head straddles the sticky header's bottom
    // edge, nudges scrollTop by the smaller amount — just enough to show
    // the heading fully, or hide it fully. Home only (the sticky header
    // only exists there). Minimal: most scroll stops have no half-cut
    // heading, so most of the time it does nothing. No-op in jsdom (all
    // rects are 0 there), so the scroll-restore test is unaffected.
    var _settleT = null;
    function settleHeadings() {
      _settleT = null;
      var main = $('#screen'), sticky = document.querySelector('.home-sticky');
      if (!main || !sticky) return;
      var sb = sticky.getBoundingClientRect().bottom;
      if (!sb) return; // no layout (jsdom) — nothing to settle
      var heads = main.querySelectorAll('.sec-head');
      for (var i = 0; i < heads.length; i++) {
        var r = heads[i].getBoundingClientRect();
        if (r.top < sb - 2 && r.bottom > sb + 2) {
          var reveal = sb - r.top + 8;  // scroll up: heading fully below header
          var hide = r.bottom - sb + 8; // scroll down: heading fully above header
          if (reveal <= hide) main.scrollTop = Math.max(0, main.scrollTop - reveal);
          else main.scrollTop = main.scrollTop + hide;
          return; // one nudge per settle; the next scroll event re-checks
        }
      }
    }
    function onScrollSettle() {
      if (_settleT) clearTimeout(_settleT);
      _settleT = setTimeout(settleHeadings, 150);
    }
    var screen = $('#screen');
    if (screen) screen.addEventListener('scroll', updateToTop, { passive: true });
    if (screen) screen.addEventListener('scroll', onScrollSettle, { passive: true });
    // jm-v209: keep the row edge fades in step as the user scrolls a row
    // sideways — one delegated listener (scroll does not bubble, so
    // capture), only touches the row that actually scrolled. Passive, and
    // it never moves scrollTop, so the heading settle and the scroll
    // restore are untouched.
    if (screen) screen.addEventListener('scroll', function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('.row-x, .chips, .catchips, .qp-grid')) {
        // jm-v210: the fade shows ONLY while the row is actually being
        // scrolled — at rest the cards are fully clear. 'scrolling' goes
        // on with every scroll event and comes off ~200ms after the last
        // one; the mask CSS only applies while it is on.
        t.classList.add('scrolling');
        updateRowFade(t);
        clearTimeout(t._fadeTimer);
        t._fadeTimer = setTimeout(function () { t.classList.remove('scrolling'); }, 200);
      }
    }, { capture: true, passive: true });
    // jm-v209: re-check the row edge fades when the viewport changes size
    // (e.g. rotating the phone) — a row that fitted may start to overflow,
    // or the other way round.
    window.addEventListener('resize', updateRowFades, { passive: true });
    $('#exit-no').addEventListener('click', App.hideExit);
    $('#exit-yes').addEventListener('click', function () {
      App.hideExit();
      if (window.JM && window.JM.exitApp) { try { window.JM.exitApp(); } catch (e) {} return; }
      // v1.20 (fix): on the website there is no native exit, so pressing
      // "Exit" used to just show "Close the app to exit" and stay on the
      // page. Now it actually leaves: window.close() first (works when
      // the tab was opened by the app), and a blank page right after if
      // the tab is still open — so the app is gone from the screen.
      try { window.close(); } catch (e) {}
      setTimeout(function () { location.href = 'about:blank'; }, 300);
    });
    window.addEventListener('hashchange', function () { App.render(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if ($('#drawer') && $('#drawer').classList.contains('open')) { hideDrawer(); return; }
        if ($('#exitdlg').classList.contains('show')) App.hideExit(); else App.back();
      }
    });
    // jm-v165: Home opens at once — the catalog loads in the background
    // and fills the sections in when it arrives. The black "Loading
    // songs…" screen is gone: Home renders right away (the genre chips
    // show; the song lists fill in a moment later), instead of the app
    // waiting for every song AND a network call before showing anything.
    if (!location.hash) location.hash = '#/home';
    App.render();
    var ld0 = document.getElementById('loading');
    if (ld0) ld0.style.display = 'none';
    // jm-v224: the admin app does not play music and does not need the
    // 9 MB song/lyrics catalog to show the Users / Sign-ups tabs, so
    // skip the catalog load + player here. It was sitting on the logo
    // for 10-15 seconds while 29,118 songs and 3,678 lyrics
    // downloaded. The Lyrics tab works without the catalog (it is a
    // plain form; the save updates the in-memory copy when loaded).
    if (!window.JM_ADMIN_APP) {
      // jm-v232: live catalog swapped in behind the bundled copy —
      // re-render so new songs appear without a blank flash.
      App.catalog.onRefresh = function () {
        try {
          App.catalog.acapellaOnly = App.store.acapellaEffective();
          App.catalog.noAcapella = App.store.noAcapellaEffective();
        } catch (e) {}
        // Fresh catalog = fresh folded search index, built in the
        // background so Search never pays for it on a keystroke.
        try { App.catalog.warmSearchIndex(); } catch (e) {}
        if (App.route === 'home' || App.route === 'settings') App.render();
      };
    }
    if (!window.JM_ADMIN_APP) App.catalog.load().then(function () {
      App.player = new window.JMPlayer(App.store);
      App.player.init();
      // jm-v222: the WebView media session is REMOVED. It was added in
      // jm-v218 as a fix attempt, but it creates a SECOND media session
      // that competes with the native MusicService session — the watch
      // can end up talking to the WebView session instead of the native
      // session that v1.43 fixed. One session only: the native one.
      // jm-v161 (integration): restore the Up Next queue from the store
      // (Stream C persists it there; Stream H syncs it across devices).
      // Without this, a synced/restored queue never showed on the queue
      // screen because the player queue starts empty on boot. Display
      // only — nothing auto-plays.
      try {
        var savedQ = App.store.get('queue') || [];
        if (savedQ.length && (!App.player.queue || !App.player.queue.length)) {
          var restored = [];
          savedQ.forEach(function (id) {
            var s = App.catalog.songById(typeof id === 'string' ? id : id.videoId);
            if (s) restored.push(s);
          });
          if (restored.length) { App.player.queue = restored; App.player.index = 0; }
        }
      } catch (e) {}
      // v1.16: apply the stored Acapella filter to the catalog (the
      // toggle used to be a dead switch) and the admin's per-user locks
      // for a restored sign-in. jm-v204: the effective value includes
      // the automatic Sefira / Three Weeks mode.
      App.catalog.acapellaOnly = App.store.acapellaEffective(); App.catalog.noAcapella = App.store.noAcapellaEffective();
      if (App.store.get('user')) App.applyUserLocks();
      // v1.16: push the car library so Android Auto shows real songs
      // even before anything has played (native shows the queue when
      // it has one).
      try {
        var carSongs = App.catalog.latestReleases(30, App.store.get('voiceFilter'), App.store.get('hiddenSongs'), App.store.get('hiddenArtists'));
        App.player._call('setCarLibraryJson', [JSON.stringify(carSongs.map(function (s) { return { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album, duration: s.duration || 0 }; }))]);
      } catch (e) {}
      App.player.on(function (ev) {
        if (ev.type === 'progress') updateProgressUI();
        else if (ev.type === 'track' || ev.type === 'mode' || ev.type === 'queue') {
          if (App.route === 'nowplaying') App.renderNowPlaying(true);
          App.updateMiniPlayer();
          // jm-v218: keep the watch / lock-screen media session in sync
          // (title, artist, play/pause) so its buttons control the song.
          // Stream H: the queue changed — push it (debounced) so the
          // other device picks it up. syncSoon is a no-op when signed
          // out and only fires 1.5s after the last change.
          if (ev.type === 'queue') App.syncSoon();
        } else if (ev.type === 'state') {
          // v1.19: a state change (play/pause) must NOT rebuild the Now
          // Playing screen. Rebuilding destroys the web YouTube iframe,
          // and the recreate that follows fires PLAYING, which would
          // rebuild again — a loop that left the video black and the
          // position frozen. Just refresh the play/pause button.
          if (App.route === 'nowplaying') updateProgressUI();
          App.updateMiniPlayer();
          // jm-v218: play/pause state for the watch / lock screen.
        } else if (ev.type === 'ad') {
          if (ev.ad) toast(App.route === 'nowplaying' ? 'Ad from YouTube \u2014 tap Skip when it shows' : 'YouTube ad playing \u2014 open the player to skip it');
          if (App.route === 'nowplaying') updateProgressUI();
        } else if (ev.type === 'error') toast(ev.message || 'Could not play this song.');
        else if (ev.type === 'saveFile') {
          if (ev.status === 'done') toast('Saved to Downloads: ' + (ev.filename || '') + (ev.videoOnly ? ' (video only, no sound)' : ''));
          else toast(ev.message || 'Could not save the file.');
        }
        else if (ev.type === 'share') {
          // v1.24: native share of the saved file finished (or failed).
          if (ev.status === 'done') toast('Shared');
          else if (ev.message) toast(ev.message);
        }
        else if (ev.type === 'update') {
          // v1.24: result of the native checkForUpdate bridge call.
          if (ev.available) {
            App._updateAvailable = true; App._updateVersion = ev.versionName || '';
            App._updateDismissed = false;
            // jm-v227: the user tapped Update — install it now instead of
            // just saying a new version is available. (On boot, when no
            // update was asked for, only the banner shows.)
            if (App._updateRequested) {
              App._updateRequested = false;
              if (App.installUpdate()) return;
            }
            toast('A new version' + (ev.versionName ? ' (' + ev.versionName + ')' : '') + ' is available');
            if (App.route === 'home') App.render();
          } else {
            // jm-v168: already on the newest version — the banner must
            // go away, not stay there telling him to update.
            App._updateAvailable = false; App._updateVersion = '';
            App._updateRequested = false;
            toast(ev.message || "You're on the latest version");
            if (App.route === 'home') App.render();
          }
        }
        else if (ev.type === 'sleep' && ev.done) toast('Sleep timer finished — music paused');
        // v1.16: offline-download events — the old code had no handler,
        // so a finished download never showed up anywhere.
        else if (ev.type === 'download') {
          if (ev.status === 'done') {
            App.store.markDownloaded(ev.videoId);
            toast('Downloaded for offline');
            if (App.route === 'downloads') App.render();
          }
          else if (ev.status === 'deleted') {
            // v1.33: the file is gone (deleted, evicted by the 1 GB cap,
            // or cleared) — drop it from the store so the Downloads list
            // stops showing a song with no file behind it.
            App.store.removeDownload(ev.videoId);
            if (App.route === 'downloads') App.render();
          }
        }
        // v1.16: new-song search results (see App.checkNewSongs).
        else if (ev.type === 'searchNewSongs') App.onNewSongsResult(ev);
      });
      // Catalog overlay from the backend (admin-added/hidden songs, banner, curated).
      App.api.overlay().then(function (o) {
        if (!o || o.error) return;
        if (o.banner != null) App.store.set('banner', o.banner);
        if (o.curated) App.store.set('curated', o.curated);
        if (o.hiddenSongs) Object.keys(o.hiddenSongs).forEach(function (k) { App.store.data.hiddenSongs[k] = true; });
        if (o.hiddenArtists) Object.keys(o.hiddenArtists).forEach(function (k) { App.store.data.hiddenArtists[k] = true; });
        if (o.editedLyrics) {
          // v1.24: admin lyrics overrides live in their own map so
          // resolveLyrics can check them FIRST (see lyrics.js step 0).
          App.catalog.adminLyrics = App.catalog.adminLyrics || {};
          Object.keys(o.editedLyrics).forEach(function (k) { App.catalog.lyrics[k] = o.editedLyrics[k]; App.catalog.adminLyrics[k] = o.editedLyrics[k]; });
        }
        if (o.addedSongs && o.addedSongs.length) App.catalog.addOverlaySongs(o.addedSongs);
        if (o.requireLogin != null) App.store.set('requireLogin', !!o.requireLogin);
        App.store.save();
        if (App.store.get('requireLogin') && !App.store.get('user')) { App.go('signin'); return; }
        if (App.route === 'home') App.render();
      });
      // Silently check whether a newer version exists for the Home
      // update banner (no bridge = no banner, ever).
      App.checkForUpdateBanner();
      if (!location.hash) location.hash = '#/home';
      App.render();
      // jm-v164: lyrics.json (5 MB) no longer blocks boot — load it in
      // the background now that Home is up, so it is ready by the time
      // the Lyrics screen or a lyrics search needs it.
      try { App.catalog.ensureLyrics(); } catch (e) {}
      // Folded Hebrew/English search index in background chunks.
      try { App.catalog.warmSearchIndex(); } catch (e) {}
      // jm-v165: genre overrides in the background too — apply his picks
      // and re-render so the genres settle.
      try { App.catalog.ensureGenreOverrides().then(function () { App.render(); }); } catch (e) {}
      // v1.19: App.render() replaces #screen — and #loading lives INSIDE
      // #screen, so it is already gone here. The old unguarded
      // getElementById('loading').style threw "Cannot read properties of
      // null (reading 'style')" on EVERY successful boot, and the catch
      // below misreported it as "Could not load the music catalog" (the
      // catalog had loaded fine). On the Admin page it stuck, because
      // nothing re-rendered after it; on Home it only flashed.
      var ld = document.getElementById('loading');
      if (ld) ld.style.display = 'none';
    }).catch(function (err) {
      // #24: a Retry button — the old screen only said "reopen the app".
      var msg = '<div class="empty">Could not load the music catalog.<br>Check the connection and try again.<br><span style="font-size:13px">' + esc(String(err && err.message || err)) + '</span><br><br><button class="btn" onclick="location.reload()">Retry</button></div>';
      var l = document.getElementById('loading');
      if (l) l.innerHTML = msg; else document.getElementById('screen').innerHTML = msg;
    });
  };

  document.addEventListener('DOMContentLoaded', App.boot);
  if (document.readyState !== 'loading') App.boot();
})();
