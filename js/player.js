/* Jewish Music — player facade.
   One interface for the UI. On Android it drives the native bridge (window.JM,
   ExoPlayer + NewPipe). On the web it drives the YouTube IFrame shim
   (js/player-web.js). Native events arrive via window.onJMEvent; web events
   come from the shim callback. Both feed the same state. */
(function () {
  'use strict';

  function Player(store) {
    this.store = store;
    this.native = (typeof window.JM !== 'undefined' && window.JM && typeof window.JM.play === 'function');
    this.backend = null;               // set in init(): native bridge or web shim
    this.current = null;               // song object
    this.queue = []; this.index = 0;
    this.playing = false; this.position = 0; this.duration = 0;
    this.mode = 'audio';               // 'audio' | 'video'
    this.shuffle = false; this.repeat = 'off';
    this.listeners = [];
    this._web = null;
    // v1.24: sleep timer state. sleepEndOfSong = stop after the song that
    // is playing now (-1 in setSleepTimer); sleepUntil = epoch ms the
    // minute timer ends at (0 = no minute timer). _sleepTrackId is the
    // song the end-of-song timer applies to — a NEW track event for a
    // different song means the old one ended, so the player pauses.
    this.sleepEndOfSong = false; this.sleepUntil = 0; this._sleepTrackId = null;
  }

  Player.prototype.on = function (fn) { this.listeners.push(fn); };
  Player.prototype._notify = function (ev) {
    this.listeners.forEach(function (fn) { try { fn(ev); } catch (e) {} });
  };

  Player.prototype.init = function () {
    var self = this;
    if (this.native) {
      this.backend = window.JM;
      window.onJMEvent = function (ev) { self._handleEvent(ev); };
    } else {
      this._web = new window.JMWebPlayer(function (ev) { self._handleEvent(ev); });
      this.backend = this._web;
    }
    // Restore settings into the player.
    var s = this.store.data;
    this.setSpeed(s.playbackSpeed || 1);
    this.setVideoQuality(s.videoQuality || 'auto');
    this.setShuffle(false); this.setRepeat('off');
    this._pushSettings();
  };

  Player.prototype._pushSettings = function () {
    var s = this.store.data, b = this.backend;
    if (!b) return;
    try {
      if (b.setEqEnabled) b.setEqEnabled(!!s.eqEnabled);
      if (b.setEqPreset) b.setEqPreset(s.eqPreset || 'Flat');
      // v1.16: custom EQ bands were never pushed on start, so a Custom
      // preset was lost on every restart (native fell back to Flat 0s).
      // Bands are stored in dB (-12..12); the native bridge takes
      // millibels, so multiply by 100 (see bindEQ in app.js — the same
      // units bug made the sliders inaudible).
      if (s.eqPreset === 'Custom' && b.setEqBand && s.eqBands) {
        for (var i = 0; i < 5; i++) b.setEqBand(i, (s.eqBands[i] || 0) * 100);
      }
      if (b.setVolumeLeveling) b.setVolumeLeveling(!!s.volumeLeveling);
      if (b.setCrossfade) b.setCrossfade(s.crossfade || 0);
      if (b.setGapless) b.setGapless(!!s.gapless);
      if (b.setMono) b.setMono(!!s.monoAudio);
      if (b.setBalance) b.setBalance(s.balance || 0);
      if (b.setDataSaver) b.setDataSaver(!!s.dataSaver);
      if (b.setOfflineOnly) b.setOfflineOnly(!!s.offlineOnly);
      if (b.setBlockVideos) b.setBlockVideos(!!s.blockVideos);
      if (b.setAcapellaOnly) b.setAcapellaOnly(!!s.acapellaOnly);
      if (b.setWifiOnlyDownloads) b.setWifiOnlyDownloads(!!s.wifiOnlyDownloads);
      if (b.setAutoQueue) b.setAutoQueue(!!s.autoQueue);
      if (b.setKeepAwake) b.setKeepAwake(!!s.keepAwake);
      // v1.16: the auto-pause toggle used to be a dead switch (never
      // pushed; the service always paused). It is pushed now.
      if (b.setAutoPauseDisconnect) b.setAutoPauseDisconnect(s.autoPauseDisconnect !== false);
      if (b.setVoiceFilter) b.setVoiceFilter(s.voiceFilter === 'hide-women' ? 'men-only' : 'all');
      if (b.setAudioQuality) b.setAudioQuality(s.audioQualityWifi || 'high', s.audioQualityMobile || 'medium');
      if (b.setDownloadQuality) b.setDownloadQuality(s.downloadQuality || 'normal');
      var src = s.streamSources || {};
      if (b.setStreamSource) Object.keys(src).forEach(function (k) {
        // WEB_CREATOR needs a YouTube sign-in the app does not have — it
        // is never actually tried (see StreamResolver), so never push it on.
        b.setStreamSource(k, k === 'WEB_CREATOR' ? false : !!src[k]);
      });
    } catch (e) {}
  };

  Player.prototype._handleEvent = function (ev) {
    ev = ev || {};
    // v1.30: the native side sends "mode" on track/state events too (not
    // just type 'mode', which it never sends). JS defaults to 'audio'
    // while native restores its mode from prefs, so sync from any event
    // that carries one — otherwise JS can think it is in audio while
    // native is in video (or the reverse) and the video poll hides the
    // surface.
    if (ev.mode === 'audio' || ev.mode === 'video') this.mode = ev.mode;
    if (ev.type === 'state') {
      if (typeof ev.playing === 'boolean') this.playing = ev.playing;
      if (ev.ended) {
        this.playing = false;
        if (this.current) this.store.recordPlay(this.current.videoId, true);
        // v1.24: the queue ended with the sleep timer on — the song is
        // over, so the timer is done. (The web shim already notifies
        // 'sleep done' itself in _onEnded, so only notify here on native.)
        if (this.sleepEndOfSong) {
          this.sleepEndOfSong = false; this._sleepTrackId = null;
          this.store.set('sleepTimer', 0);
          if (this.native) this._notify({ type: 'sleep', done: true });
        }
        // Stream C: autoplay — the queue ended. Only the web/PC shim
        // ever sends ev.ended (the native sendState has no such field;
        // the native player auto-queues itself in
        // PlayerManager.autoQueueMore), so this branch is shim-only:
        // append similar songs and the shim's own next() — which runs
        // right after this event — advances onto the first of them.
        else if (this._autoplayShouldContinue()) {
          this._autoplayContinue();
        }
      }
    } else if (ev.type === 'progress') {
      this.position = ev.position || 0; this.duration = ev.duration || this.duration;
    } else if (ev.type === 'track') {
      var s = null;
      if (ev.videoId && window.JMApp && window.JMApp.catalog) s = window.JMApp.catalog.songById(ev.videoId);
      if (s) this.current = s;
      else if (ev.videoId) this.current = { videoId: ev.videoId, title: ev.title || '', artist: ev.artist || '' };
      this.position = 0; this.duration = 0;
      // v1.24: end-of-song sleep timer — the native player auto-advances
      // to the next track when a song ends, so a 'track' event for a
      // DIFFERENT song means the timed song is over: pause at once.
      // (A track event for the same song — e.g. a replay — is not the end.)
      if (this.sleepEndOfSong && ev.videoId && this._sleepTrackId && ev.videoId !== this._sleepTrackId) {
        this.sleepEndOfSong = false; this._sleepTrackId = null;
        this.store.set('sleepTimer', 0);
        this._notify({ type: 'sleep', done: true });
        this.pause();
        return;
      }
      // Stream F (21): a new track started — start resolving the next one.
      this.precacheNext();
    } else if (ev.type === 'queue') {
      // Stream C: COPY the backend queue — the web shim emits its own
      // live array, and assigning it directly ALIASES the two queues, so
      // every add/move ran twice (once on each side): Play next inserted
      // the song twice, a ▼ move moved it down and straight back, and
      // Add to queue grew the stored queue by 2. (Native sends a fresh
      // array each time, so Android never aliased.)
      if (ev.queue) this.queue = ev.queue.slice();
      if (typeof ev.index === 'number') this.index = ev.index;
      // Stream C: the backend queue changed (next/prev, native
      // auto-queue) — keep the persisted Up Next in sync.
      this._persistQueue();
    } else if (ev.type === 'ad') {
      this.adShowing = !!ev.ad; // jm-v249: YouTube ad in the web embed
    } else if (ev.type === 'mode') {
      this.mode = ev.mode || this.mode;
    } else if (ev.type === 'error') {
      this._notify({ type: 'error', message: ev.message || 'Could not play this song.' });
      return;
    }
    this._notify(ev);
  };

  Player.prototype._call = function (name, args) {
    try {
      var b = this.backend;
      if (b && typeof b[name] === 'function') return b[name].apply(b, args || []);
    } catch (e) {}
    return undefined;
  };

  Player.prototype.playSong = function (song, queueList) {
    if (!song) return;
    if (queueList && queueList.length) {
      this.queue = queueList.slice();
      this.index = queueList.indexOf(song);
      // Stream C: Math.max(0, ...) used to defeat this branch — a song
      // tapped from a list that does not contain it (e.g. a Home card)
      // never joined the queue, so the player played one song while Up
      // Next highlighted another. Unshift it so current and index agree.
      if (this.index < 0) { this.queue.unshift(song); this.index = 0; }
      // v1.11: the queue MUST be a JSON string before it crosses the bridge.
      // A raw JS array passed to a Java String parameter arrives as the
      // literal string "undefined", so new JSONArray("undefined") threw and
      // the queue never loaded (toast "Value undefined of type
      // java.lang.String..."). Same for play(): pass plain strings, not an
      // object, so the Java signature (videoId, title, artist, album) gets
      // real values even if the native shim is not installed yet.
      this._call('playQueue', [JSON.stringify(this.queue.map(function (s) { return { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album }; })), this.index]);
    } else {
      this.queue = [song]; this.index = 0;
      this._call('play', [song.videoId, song.title || '', song.artist || '', song.album || '']);
    }
    this.current = song; this.playing = this.native; this.position = 0; this.duration = song.duration || 0; // jm-v247 web: playing only when YT reports it
    this.store.recordPlay(song.videoId, false);
    this._persistQueue();
    this._notify({ type: 'track', videoId: song.videoId });
    if (this.native) this._notify({ type: 'state', playing: true });
    // Stream F (21): start resolving the next song in the queue now.
    this.precacheNext();
  };
  Player.prototype.playMix = function (songs) {
    if (!songs || !songs.length) return;
    this.playSong(songs[0], songs);
  };
  // v1.11: save the ACTUAL audio/video file to the phone's Downloads folder
  // (real file, can be moved to an SD card). Native only — the web player
  // has no direct stream URL (YouTube IFrame API), so there it just says so.
  // Stream F (20): storage guardrail — never use the last 500 MB of
  // device storage for downloads. checkStorageForDownload resolves true
  // when a download of estBytes can go ahead and still leave 500 MB
  // free. Native: the bridge reports free bytes if it has
  // getFreeSpaceBytes; otherwise (and on web)
  // navigator.storage.estimate() is used. When nothing can report free
  // space the download is allowed (fail-open) rather than blocking
  // everything on an unknown.
  Player.prototype.checkStorageForDownload = function (estBytes) {
    var RESERVE = 500 * 1024 * 1024;
    var need = RESERVE + (estBytes || 0);
    var free = null;
    try {
      if (this.native && this.backend && typeof this.backend.getFreeSpaceBytes === 'function') {
        var fb = this.backend.getFreeSpaceBytes();
        if (typeof fb === 'number' && fb >= 0) free = fb;
      }
    } catch (e) {}
    if (free !== null) return Promise.resolve(free >= need);
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      return navigator.storage.estimate().then(function (est) {
        if (!est || typeof est.quota !== 'number') return true;
        return (est.quota - (est.usage || 0)) >= need;
      }).catch(function () { return true; });
    }
    return Promise.resolve(true);
  };
  // Rough size of one download, for the guardrail only: audio ~8 MB,
  // video ~40 MB. The Downloads screen reports the real total from the
  // native bridge; this is only the pre-download estimate.
  Player.prototype.estimateDownloadBytes = function (song, isVideo) {
    if (isVideo) return 40 * 1024 * 1024;
    var q = (this.store && this.store.get('downloadQuality')) || 'normal';
    return (q === 'low' ? 2 : q === 'high' ? 10 : 5) * 1024 * 1024;
  };
  // Direct audio stream URL for Chromecast, when one is available.
  // Today neither backend exposes one (web = YouTube IFrame, native =
  // ExoPlayer/NewPipe behind the bridge), so this resolves null and
  // Cast says so plainly. If a resolver appears — song.streamUrl, or
  // a bridge/shim getStreamUrl / resolveStreamUrl / getAudioStreamUrl
  // returning a URL string, {url, contentType}, a JSON string of
  // that, or a Promise of any of those — Cast starts working with no
  // UI change. Resolves {url, contentType} or null; never rejects.
  Player.prototype.getStreamUrl = function (song) {
    song = song || this.current;
    if (!song) return Promise.resolve(null);
    function normalize(val) {
      if (!val) return null;
      if (typeof val === 'string') {
        if (/^https?:\/\//i.test(val)) return { url: val, contentType: '' };
        try { return normalize(JSON.parse(val)); } catch (e) { return null; }
      }
      if (typeof val === 'object') {
        var url = val.url || val.streamUrl || val.audioUrl || '';
        if (/^https?:\/\//i.test(url)) {
          return { url: url, contentType: val.contentType || val.mimeType || val.type || '' };
        }
      }
      return null;
    }
    var direct = normalize(song.streamUrl || song.audioUrl || song.url || '');
    if (direct) return Promise.resolve(direct);
    var sources = [this.backend, this._web, (typeof window !== 'undefined') ? window.JM : null];
    var names = ['getStreamUrl', 'resolveStreamUrl', 'getAudioStreamUrl', 'getCurrentStreamUrl'];
    for (var i = 0; i < sources.length; i++) {
      var src = sources[i];
      if (!src) continue;
      for (var j = 0; j < names.length; j++) {
        if (typeof src[names[j]] !== 'function') continue;
        try {
          var ret = src[names[j]](song.videoId);
          return Promise.resolve(ret).then(normalize).catch(function () { return null; });
        } catch (e) { return Promise.resolve(null); }
      }
    }
    return Promise.resolve(null);
  };
  // Stream F (21): pre-cache the next song in the queue while the
  // current one plays, so playback survives dead zones. Web: the shim
  // pre-resolves the next song (cover + oEmbed warm-up). Native: the
  // bridge precaches if it has a precache call. Never throws and never
  // touches playback state.
  Player.prototype.precacheNext = function () {
    try {
      if (!this.queue || !this.queue.length) return;
      var nxt = this.queue[(this.index + 1) % this.queue.length];
      if (!nxt || !nxt.videoId) return;
      if (this.current && nxt.videoId === this.current.videoId) return;
      if (this._web && typeof this._web.precache === 'function') this._web.precache(nxt.videoId);
      else if (this.native) this._call('precache', [nxt.videoId]);
    } catch (e) {}
  };
  Player.prototype.saveFile = function (song, isVideo) {
    if (!song) return;
    if (this.native) {
      this._call('saveFile', [song.videoId, song.title || '', song.artist || '', !!isVideo]);
    } else {
      this._notify({ type: 'saveFile', status: 'error', message: 'Saving a file works in the Android app.' });
    }
  };
  Player.prototype.pause = function () { this.playing = false; this._call('pause'); this._notify({ type: 'state', playing: false }); };
  Player.prototype.resume = function () { if (this.native) this.playing = true; this._call('resume'); if (this.native) this._notify({ type: 'state', playing: true }); }; // jm-v247
  Player.prototype.toggle = function () { if (this.playing) this.pause(); else this.resume(); };
  Player.prototype.next = function () { this._call('next'); };
  Player.prototype.prev = function () { this._call('prev'); };
  // v1.16: REAL "Play next" — inserts the song right after the current
  // one in the JS queue and in the native queue (bridge playNext).
  // The old UI only showed a toast and queued nothing.
  Player.prototype.playNext = function (song) {
    if (!song) return;
    var at = this.index + 1;
    if (at < 0) at = 0;
    if (at > this.queue.length) at = this.queue.length;
    this.queue.splice(at, 0, song);
    this._call('playNext', [song.videoId, song.title || '', song.artist || '', song.album || '']);
    this._persistQueue();
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
  };
  // Stream C: persist the Up Next queue (store key `queue`, an array of
  // videoIds) so another stream can sync it across devices later.
  Player.prototype._persistQueue = function () {
    if (!this.store) return;
    try {
      this.store.set('queue', this.queue.map(function (s) { return (s && s.videoId) || s; }).filter(Boolean).slice(0, 200));
    } catch (e) {}
  };
  // Stream C: is playback driven by the web YouTube shim? True on the
  // web app (this._web) and on the PC app (window.JM exists but playback
  // is delegated to the shim by preload.js — the PC bridge has no
  // getAssetText, which the Android bridge has). False on Android, where
  // the native ExoPlayer owns the queue.
  Player.prototype._isShimBacked = function () {
    if (this._web) return true;
    if (this.native && typeof window !== 'undefined' && window.JM && typeof window.JM.getAssetText !== 'function') return true;
    return false;
  };
  // Stream C: push the JS queue back into the native player after an
  // add/move (the bridge has no add-one / move-one call). Same pattern
  // as removeFromQueue: the rebuild restarts the current track from 0,
  // so a delayed seek puts it back.
  Player.prototype._rebuildNativeQueue = function () {
    var self = this, oldPos = this.position;
    this._call('playQueue', [JSON.stringify(this.queue.map(function (s) { return { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album }; })), this.index]);
    if (this.current) {
      setTimeout(function () { try { self.seekTo(oldPos); } catch (e) {} }, 600);
    }
  };
  // Stream C: "Add to queue" — append the song to the end of Up Next.
  // If nothing is playing yet, just play it.
  Player.prototype.addToQueue = function (song) {
    if (!song) return;
    if (!this.current && !this.queue.length) { this.playSong(song, [song]); return; }
    this.queue.push(song);
    if (this._isShimBacked()) this._call('addToQueue', [song.videoId, song.title || '', song.artist || '', song.album || '']);
    else if (this.native) this._rebuildNativeQueue();
    this._persistQueue();
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
  };
  // Stream C: move one queue item from index `from` to index `to`
  // (the final position). The current-song pointer stays on the same
  // song. Returns false when nothing moved.
  Player.prototype.moveInQueue = function (from, to) {
    if (from == null || to == null || from < 0 || to < 0 || from >= this.queue.length || to >= this.queue.length || from === to) return false;
    var item = this.queue.splice(from, 1)[0];
    this.queue.splice(to, 0, item);
    if (this.index === from) this.index = to;
    else if (from < this.index && to >= this.index) this.index--;
    else if (from > this.index && to <= this.index) this.index++;
    if (this._isShimBacked()) this._call('moveInQueue', [from, to]);
    else if (this.native) this._rebuildNativeQueue();
    this._persistQueue();
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
    return true;
  };
  // Stream C: songs similar to `seed`, for queue recommendations and
  // autoplay. Same artist first, then the same genre, then artists from
  // the listening history, then anything else — shuffled inside each
  // band so the order is not the same every time. The pool is
  // catalog.visibleSongs, so the women's-voices filter, hidden
  // songs/artists and Acapella Only (STRICT per-song title match) all
  // apply; songs already in the queue never come back.
  Player.prototype.similarSongs = function (seed, n) {
    n = n || 8;
    var app = (typeof window !== 'undefined') ? window.JMApp : null;
    var cat = app && app.catalog;
    if (!cat || !cat.loaded || !seed) return [];
    var store = this.store;
    var vf = store.get('voiceFilter'), hidden = store.get('hiddenSongs') || {}, hiddenArtists = store.get('hiddenArtists') || {};
    var pool = cat.visibleSongs(vf, hidden, hiddenArtists);
    var inQ = {};
    this.queue.forEach(function (s) { if (s) inQ[s.videoId] = true; });
    inQ[seed.videoId] = true;
    var seedGenre = (cat.byId[seed.artistId] || {}).g || '';
    var counts = {};
    (store.get('history') || []).forEach(function (h) {
      var s = cat.songById(h.videoId);
      if (s) counts[s.artistId] = (counts[s.artistId] || 0) + 1;
    });
    var bands = [[], [], [], []];
    pool.forEach(function (s) {
      if (inQ[s.videoId]) return;
      var b = 0;
      if (s.artistId === seed.artistId) b = 3;
      else if (seedGenre && ((cat.byId[s.artistId] || {}).g || '') === seedGenre) b = 2;
      else if (counts[s.artistId]) b = 1;
      bands[b].push(s);
    });
    var out = [];
    for (var i = 3; i >= 0; i--) {
      var band = bands[i];
      for (var j = band.length - 1; j > 0; j--) { var k = Math.floor(Math.random() * (j + 1)); var t = band[j]; band[j] = band[k]; band[k] = t; }
      out = out.concat(band);
      if (out.length >= n) break;
    }
    return out.slice(0, n);
  };
  // Stream C: autoplay — keep playing after the list ends?
  Player.prototype._autoplayShouldContinue = function () {
    if (this.store.get('autoplay') === false) return false;
    if (this.repeat !== 'off') return false;
    if (!this.current || !this.queue.length) return false;
    return this.index >= this.queue.length - 1;
  };
  // Stream C: the queue ended — append similar songs to the JS queue
  // and to the backend queue, so playback continues endlessly.
  Player.prototype._autoplayContinue = function () {
    var more = this.similarSongs(this.current, 8);
    if (!more.length) return;
    var self = this;
    more.forEach(function (s) { self.queue.push(s); });
    this._persistQueue();
    this._call('appendToQueue', [JSON.stringify(more.map(function (s) { return { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album }; }))]);
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
  };
  // v1.16: offline download. Native only — the web player has no direct
  // stream URL, so there it just says so. The native 'download' event
  // (done) is handled in app.js, which marks the song downloaded.
  // v1.30: mode-aware offline download — video mode saves a .mp4, audio
  // mode saves a .m4a. Mirrors Save file, which already did this.
  Player.prototype.download = function (song) {
    if (!song) return;
    if (this.native) {
      // Pass title/artist/album too when the bridge can take them, so
      // the saved file is named/tagged properly. Feature-detect: a
      // capability flag, or the bridge function's declared arity
      // (Java bridge methods may report 0, so also try the 5-arg call
      // and fall back to the old 2-arg call if it throws).
      var b = this.backend;
      var args5 = [song.videoId, this.mode === 'video',
        song.title || '', song.artist || '', song.album || ''];
      var supportsMeta = !!(b && (b.downloadSupportsMetadata || b.hasDownloadMetadata ||
        (typeof b.download === 'function' && b.download.length >= 5)));
      if (supportsMeta) {
        this._call('download', args5);
      } else {
        try {
          if (!b || typeof b.download !== 'function') throw new Error('no download bridge');
          b.download.apply(b, args5);
        } catch (e) {
          this._call('download', [song.videoId, this.mode === 'video']);
        }
      }
    } else {
      this._notify({ type: 'error', message: 'Downloading works in the Android app.' });
    }
  };
  Player.prototype.seekTo = function (sec) { this.position = sec; this._call('seekTo', [sec]); this._notify({ type: 'progress', position: sec, duration: this.duration }); };
  Player.prototype.setSpeed = function (s) { this.store.set('playbackSpeed', s); this._call('setSpeed', [s]); };
  Player.prototype.setVideoQuality = function (q) { this.store.set('videoQuality', q); this._call('setVideoQuality', [q]); };
  Player.prototype.setMode = function (mode) {
    // Block Videos means audio only: refuse any switch into video mode,
    // so a video card tap or the Now Playing toggle can't get video
    // playing while videos are blocked.
    if (mode === 'video' && this.store && this.store.get('blockVideos')) return;
    this.mode = mode;
    this._call('setAudioVideo', [mode]);
    this._notify({ type: 'mode', mode: mode });
  };
  Player.prototype.setSleepTimer = function (min) {
    // v1.24: min === -1 means "End of current song". The native bridge
    // only knows minute timers, so clear any native timer (0) and let
    // the JS side stop playback when the song ends (see _handleEvent
    // 'track' / 'state'). The web shim gets the same flag.
    if (min === -1) {
      this.sleepEndOfSong = true;
      this.sleepUntil = 0;
      this._sleepTrackId = this.current ? this.current.videoId : null;
      this.store.set('sleepTimer', -1);
      this._call('setSleepTimer', [0]);
      if (this._web && this._web.setSleepEndOfSong) this._web.setSleepEndOfSong(true);
      this._notify({ type: 'sleep', minutes: -1 });
      return;
    }
    this.sleepEndOfSong = false; this._sleepTrackId = null;
    if (this._web && this._web.setSleepEndOfSong) this._web.setSleepEndOfSong(false);
    // v1.24: remember when the minute timer ends, so the Now Playing
    // sleep button can show the countdown (the native side never reports it).
    this.sleepUntil = min > 0 ? Date.now() + min * 60000 : 0;
    this.store.set('sleepTimer', min);
    this._call('setSleepTimer', [min]);
    this._notify({ type: 'sleep', minutes: min });
  };
  // Seconds left on the minute timer (0 = none); -1 = end-of-song timer.
  Player.prototype.sleepRemainingSec = function () {
    if (this.sleepEndOfSong) return -1;
    if (!this.sleepUntil) return 0;
    return Math.max(0, Math.round((this.sleepUntil - Date.now()) / 1000));
  };
  // v1.24: remove one song from Up Next. The bridge has no remove-one
  // call, so the native queue is rebuilt without it via the existing
  // playQueue call (JSON string, same as playSong). Removing the song
  // that is playing starts the next one; removing any other song keeps
  // the current song and restores its position afterwards (the rebuild
  // restarts the current track from 0, so a delayed seek puts it back).
  Player.prototype.removeFromQueue = function (idx) {
    if (idx == null || idx < 0 || idx >= this.queue.length) return false;
    var wasCurrent = idx === this.index;
    var oldPos = this.position;
    this.queue.splice(idx, 1);
    if (!this.queue.length) {
      this.index = 0;
      this.stop();
      this._persistQueue();
      this._notify({ type: 'queue', queue: [], index: 0 });
      return true;
    }
    if (wasCurrent) {
      this.index = Math.min(idx, this.queue.length - 1);
      this.current = this.queue[this.index];
      this.position = 0; this.duration = this.current.duration || 0;
    } else if (idx < this.index) {
      this.index--;
    }
    this._call('playQueue', [JSON.stringify(this.queue.map(function (s) { return { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album }; })), this.index]);
    if (!wasCurrent && this.current) {
      var self = this;
      setTimeout(function () { try { self.seekTo(oldPos); } catch (e) {} }, 600);
    }
    this._persistQueue();
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
    if (wasCurrent) {
      this._notify({ type: 'track', videoId: this.current.videoId });
      this._notify({ type: 'state', playing: true });
    }
    return true;
  };
  Player.prototype.setShuffle = function (b) { this.shuffle = !!b; this._call('setShuffle', [!!b]); this._notify({ type: 'shuffle', value: !!b }); };
  // jm-v238: turning Shuffle ON reshuffles the songs still to come,
  // fresh crypto random every press — before, it only set a flag and
  // the queue kept playing in the same order. Current song keeps playing.
  Player.prototype.reshuffleRemaining = function () {
    if (!this.queue || this.queue.length - this.index < 3) return;
    var idx = [];
    for (var i = this.index + 1; i < this.queue.length; i++) idx.push(i);
    for (var a = idx.length - 1; a > 0; a--) {
      var b;
      if (window.crypto && crypto.getRandomValues) { var u = new Uint32Array(1); crypto.getRandomValues(u); b = u[0] % (a + 1); }
      else b = Math.floor(Math.random() * (a + 1));
      var t = idx[a]; idx[a] = idx[b]; idx[b] = t;
    }
    var old = this.queue.slice();
    for (var k = 0; k < idx.length; k++) this.queue[this.index + 1 + k] = old[idx[k]];
    if (this._isShimBacked() && this._web && this._web.queue && this._web.queue.length === old.length) {
      var wold = this._web.queue.slice();
      for (var m = 0; m < idx.length; m++) this._web.queue[this.index + 1 + m] = wold[idx[m]];
    } else if (this.native) {
      this._rebuildNativeQueue();
    }
    this._persistQueue();
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
  };
  Player.prototype.setRepeat = function (r) { this.repeat = r; this._call('setRepeat', [r]); this._notify({ type: 'repeat', value: r }); };
  Player.prototype.stop = function () {
    this.pause(); this.current = null; this.playing = false; this.position = 0; this.duration = 0;
    this._notify({ type: 'stopped' });
  };

  window.JMPlayer = Player;
})();
