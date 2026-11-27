/* Jewish Music — WEB player shim.
   Used ONLY when window.JM (native Android bridge) is absent — i.e. the web
   apps. Implements the SAME interface as the native bridge (see
   ARCHITECTURE.md) using the YouTube IFrame Player API, so the same UI code
   runs on Android and on the web.
   Notes / known limits (already agreed with the user):
   - No offline .m4a downloads on the iPhone web app (Safari limit).
   - EQ / mono / balance / volume leveling / crossfade / gapless are native-only
     (AudioEffect on ExoPlayer); on web these settings are stored and shown,
     but cannot change the YouTube audio. The UI says so where it matters.
   - Audio/Video toggle uses ONE player instance: audio mode hides the video
     element and shows artwork; video mode shows it — same second, no restart. */
(function () {
  'use strict';
  var YT_API = 'https://www.youtube.com/iframe_api';

  function WebPlayer(onEvent) {
    this.onEvent = onEvent || function () {};
    this.player = null; this.ready = false; this.queue = []; this.index = 0;
    this.mode = 'audio'; this.shuffle = false; this.repeat = 'off';
    this.speed = 1; this.quality = 'auto'; this.sleepUntil = 0; this.sleepTimerId = null;
    this.current = null; this._progressId = null; this._pendingPlay = null;
    this._loadAPI();
  }
  WebPlayer.prototype._loadAPI = function () {
    var self = this;
    if (window.YT && window.YT.Player) { this._create(); return; }
    var tag = document.createElement('script'); tag.src = YT_API;
    document.head.appendChild(tag);
    var prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () { if (prev) prev(); self._create(); };
    // Fallback: if the API never loads (offline), keep UI usable.
    setTimeout(function () {
      if (!self.ready && window.YT && window.YT.Player) self._create();
    }, 8000);
  };
  WebPlayer.prototype._create = function () {
    var self = this;
    if (this.player) return;
    var holder = document.getElementById('yt-holder');
    if (!holder) { holder = document.createElement('div'); holder.id = 'yt-holder'; document.body.appendChild(holder); }
    var div = document.createElement('div'); div.id = 'yt-player'; holder.appendChild(div);
    this.player = new YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0 },
      events: {
        onReady: function () {
          self.ready = true;
          if (self._pendingPlay) { var p = self._pendingPlay; self._pendingPlay = null; self.play(p[0], p[1]); }
        },
        onStateChange: function (e) {
          var st = e.data;
          if (st === YT.PlayerState.PLAYING) { self._emit('state', { playing: true }); self._startProgress(); self._applyQuality(); }
          else if (st === YT.PlayerState.PAUSED) { self._emit('state', { playing: false }); self._stopProgress(); }
          else if (st === YT.PlayerState.ENDED) { self._emit('state', { playing: false, ended: true }); self._stopProgress(); self._onEnded(); }
          else if (st === YT.PlayerState.BUFFERING) { self._emit('state', { buffering: true }); }
        },
        onError: function (e) { self._emit('error', { code: e.data, message: 'This video could not play. Trying the next one…' }); self.next(); }
      }
    });
  };
  WebPlayer.prototype._emit = function (type, data) {
    var ev = Object.assign({ type: type }, data || {});
    if (type === 'track' && this.current) { ev.videoId = this.current.videoId; ev.title = this.current.title; ev.artist = this.current.artist; }
    this.onEvent(ev);
  };
  WebPlayer.prototype._startProgress = function () {
    var self = this; this._stopProgress();
    this._progressId = setInterval(function () {
      if (!self.player || !self.player.getCurrentTime) return;
      self._emit('progress', { position: self.player.getCurrentTime(), duration: self.player.getDuration() || 0 });
    }, 500);
  };
  WebPlayer.prototype._stopProgress = function () { if (this._progressId) { clearInterval(this._progressId); this._progressId = null; } };
  WebPlayer.prototype._applyQuality = function () {
    if (!this.player || !this.player.setPlaybackQuality) return;
    var q = this.quality === 'auto' ? 'default' : (this.quality === '1080p' ? 'hd1080' : this.quality === '720p' ? 'hd720' : this.quality === '360p' ? 'large' : 'small');
    try { this.player.setPlaybackQuality(q); } catch (e) {}
    try { this.player.setPlaybackRate(this.speed); } catch (e) {}
  };
  WebPlayer.prototype._onEnded = function () {
    if (this.repeat === 'one') { this.seekTo(0); this.resume(); return; }
    this.next();
  };

  // ---- JM bridge interface ----
  WebPlayer.prototype.play = function (videoId, meta) {
    meta = meta || {};
    if (!this.ready || !this.player || !this.player.loadVideoById) { this._pendingPlay = [videoId, meta]; return; }
    this.current = { videoId: videoId, title: meta.title || '', artist: meta.artist || '', album: meta.album || '' };
    this.player.loadVideoById(videoId);
    this._emit('track', {});
    this._emit('state', { playing: true });
  };
  WebPlayer.prototype.playQueue = function (list, index) {
    // v1.17: the facade JSON-stringifies the queue before it crosses the
    // bridge (v1.11 — the native bridge needs a JSON string). The old shim
    // did (list||[]).map(...) on the raw STRING, which threw (silently
    // swallowed by Player._call), so the shim queue stayed empty and
    // Next/Prev did nothing on the web app. Parse it first.
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (e) { list = []; }
    }
    this.queue = (list || []).map(function (it) { return typeof it === 'string' ? { videoId: it } : it; });
    this.index = index || 0;
    var cur = this.queue[this.index];
    if (cur) this.play(cur.videoId, cur);
    this._emit('queue', { queue: this.queue, index: this.index });
  };
  WebPlayer.prototype.pause = function () { if (this.player && this.player.pauseVideo) this.player.pauseVideo(); };
  WebPlayer.prototype.resume = function () { if (this.player && this.player.playVideo) this.player.playVideo(); };
  WebPlayer.prototype.next = function () {
    if (!this.queue.length) return;
    if (this.shuffle) this.index = Math.floor(Math.random() * this.queue.length);
    else this.index = (this.index + 1) % this.queue.length;
    var cur = this.queue[this.index];
    if (cur) this.play(cur.videoId, cur);
    this._emit('queue', { queue: this.queue, index: this.index });
  };
  WebPlayer.prototype.prev = function () {
    if (!this.queue.length) return;
    this.index = (this.index - 1 + this.queue.length) % this.queue.length;
    var cur = this.queue[this.index];
    if (cur) this.play(cur.videoId, cur);
    this._emit('queue', { queue: this.queue, index: this.index });
  };
  WebPlayer.prototype.seekTo = function (sec) { if (this.player && this.player.seekTo) this.player.seekTo(sec, true); };
  WebPlayer.prototype.setSpeed = function (s) { this.speed = s; if (this.player && this.player.setPlaybackRate) { try { this.player.setPlaybackRate(s); } catch (e) {} } };
  WebPlayer.prototype.setVideoQuality = function (q) { this.quality = q; this._applyQuality(); };
  WebPlayer.prototype.setAudioVideo = function (mode) {
    this.mode = mode;
    this._emit('mode', { mode: mode });
  };
  WebPlayer.prototype.setSleepTimer = function (minutes) {
    var self = this;
    if (this.sleepTimerId) { clearTimeout(this.sleepTimerId); this.sleepTimerId = null; }
    if (minutes > 0) {
      this.sleepUntil = Date.now() + minutes * 60000;
      this.sleepTimerId = setTimeout(function () { self.pause(); self.sleepUntil = 0; self._emit('sleep', { done: true }); }, minutes * 60000);
    } else this.sleepUntil = 0;
  };
  WebPlayer.prototype.setShuffle = function (b) { this.shuffle = !!b; };
  WebPlayer.prototype.setRepeat = function (r) { this.repeat = r; };
  WebPlayer.prototype.setEqPreset = function () {};
  WebPlayer.prototype.setEqBand = function () {};
  WebPlayer.prototype.setEqEnabled = function () {};
  WebPlayer.prototype.setVolumeLeveling = function () {};
  WebPlayer.prototype.setCrossfade = function () {};
  WebPlayer.prototype.setGapless = function () {};
  WebPlayer.prototype.setMono = function () {};
  WebPlayer.prototype.setBalance = function () {};
  WebPlayer.prototype.setAudioQuality = function () {};
  WebPlayer.prototype.setDataSaver = function () {};
  WebPlayer.prototype.setOfflineOnly = function () {};
  WebPlayer.prototype.setBlockVideos = function () {};
  WebPlayer.prototype.setAcapellaOnly = function () {};
  WebPlayer.prototype.setWifiOnlyDownloads = function () {};
  WebPlayer.prototype.setAutoQueue = function () {};
  WebPlayer.prototype.setKeepAwake = function () {};
  WebPlayer.prototype.setVoiceFilter = function () {};
  WebPlayer.prototype.setAutoPauseDisconnect = function () {};
  WebPlayer.prototype.setCarLibraryJson = function () {};
  WebPlayer.prototype.saveTextFile = function () { return ''; };
  // v1.16: play-next on the web shim — insert after the current index
  // in the shim's own queue (player.js keeps the JS queue in sync).
  WebPlayer.prototype.playNext = function (videoId, title, artist, album) {
    if (!videoId) return;
    var at = this.index + 1;
    if (at < 0) at = 0;
    if (at > this.queue.length) at = this.queue.length;
    this.queue.splice(at, 0, { videoId: videoId, title: title || '', artist: artist || '', album: album || '' });
  };
  WebPlayer.prototype.searchNewSongs = function () { return Promise.resolve({ error: 'web: new-song pull is native-only; catalog updates come from the Admin overlay' }); };
  WebPlayer.prototype.download = function (videoId) { return Promise.resolve({ error: 'web: downloads are not available in the web app (iPhone/Safari limit)' }); };
  WebPlayer.prototype.getDownloadSize = function () { return Promise.resolve({ bytes: 0 }); };
  WebPlayer.prototype.clearCache = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.exportPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.importPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.getStreamSources = function () { return Promise.resolve({ sources: [] }); };
  WebPlayer.prototype.setStreamSource = function () {};

  window.JMWebPlayer = WebPlayer;
})();
