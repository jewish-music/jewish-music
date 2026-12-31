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
    this._precachedId = null; // Stream F (21): last videoId precached
    // v1.19: resume state for the Audio/Video toggle. The YouTube iframe
    // must NEVER be moved in the DOM (moving it reloads it and kills
    // playback), so a mode switch recreates the player in the right
    // container instead. _lastPos is the live position (updated by the
    // progress ticker); _resumePos is the position a recreate must start
    // at; _loadedVideoId is the video the live player last loaded.
    this._lastPos = 0; this._loadedVideoId = null; this._resumePos = 0;
    this._state = -1; this._watchdog = null; // jm-v247 real YT state
    this._adShowing = false; this._adVotes = 0; // jm-v249 YouTube ad detection
    this._loadAPI();
    this._setupMediaSession();
  }
  // Media Session API (web apps — iPhone / PC): the song shows on the
  // lock screen and in the system media controls, with play / pause /
  // next / previous. Guarded — the Android WebView may not have it, and
  // the native player already reports to the system itself.
  WebPlayer.prototype._setupMediaSession = function () {
    var self = this;
    try {
      if (!('mediaSession' in navigator) || !navigator.mediaSession) return;
      navigator.mediaSession.setActionHandler('play', function () { self.resume(); });
      navigator.mediaSession.setActionHandler('pause', function () { self.pause(); });
      navigator.mediaSession.setActionHandler('previoustrack', function () { self.prev(); });
      navigator.mediaSession.setActionHandler('nexttrack', function () { self.next(); });
    } catch (e) { /* Media Session not supported — ignore */ }
  };
  WebPlayer.prototype._updateMediaSession = function () {
    try {
      if (!('mediaSession' in navigator) || !navigator.mediaSession || !this.current) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: this.current.title || 'Jewish Music',
        artist: this.current.artist || '',
        album: this.current.album || '',
        artwork: [{ src: 'https://i.ytimg.com/vi/' + this.current.videoId + '/hqdefault.jpg', sizes: '320x180', type: 'image/jpeg' }]
      });
    } catch (e) { /* ignore */ }
  };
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
  WebPlayer.prototype._create = function (parentEl) {
    var self = this;
    if (this.player) return;
    // v1.19: the player is created in the given container (the video box
    // in video mode, the hidden holder in audio mode). It is NEVER moved
    // afterwards — moving a YouTube iframe reloads it and kills playback.
    // jm-v247: ONE permanent player in #yt-holder, created once and
    // NEVER destroyed/moved/recreated. The old destroy+recreate on every
    // screen/track change lost the tap gesture, so iOS blocked autoplay
    // and left the YouTube thumbnail + red play button on screen (and a
    // stale one — Lucky Abba stayed while titles changed). app.js only
    // repositions the holder with CSS over the video box.
    var holder = document.getElementById('yt-holder');
    if (!holder) { holder = document.createElement('div'); holder.id = 'yt-holder'; document.body.appendChild(holder); }
    var div = document.createElement('div'); div.id = 'yt-player'; holder.appendChild(div);
    this.player = new YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, cc_load_policy: 0 },
      events: {
        onReady: function () {
          self.ready = true;
          if (self._pendingPlay) { var p = self._pendingPlay; self._pendingPlay = null; self.play(p[0], p[1]); }
        },
        onStateChange: function (e) {
          var st = e.data; self._state = st;
          if (st === YT.PlayerState.PLAYING) { self._clearWatchdog(); self._emit('state', { playing: true }); self._startProgress(); self._applyQuality(); }
          else if (st === YT.PlayerState.PAUSED) { self._emit('state', { playing: false }); self._stopProgress(); }
          else if (st === YT.PlayerState.ENDED) { self._emit('state', { playing: false, ended: true }); self._stopProgress(); self._onEnded(); }
          else if (st === YT.PlayerState.BUFFERING) { self._emit('state', { buffering: true }); }
          else if (st === YT.PlayerState.CUED || st === YT.PlayerState.UNSTARTED) { self._emit('state', { playing: false, cued: true }); }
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
      var t = self.player.getCurrentTime();
      // v1.19: remember the live position — a mode switch recreates the
      // player and must resume from here, at the same second.
      if (isFinite(t) && t >= 0 && !self._adShowing) self._lastPos = t;
      self._checkAd();
      self._emit('progress', { position: t, duration: self.player.getDuration() || 0 });
    }, 500);
  };
  WebPlayer.prototype._stopProgress = function () { if (this._progressId) { clearInterval(this._progressId); this._progressId = null; } };
  // jm-v249: ads come from the YouTube embed itself (audio mode too —
  // same hidden player). The API has no ad event, but while an ad plays
  // getVideoData() reports the AD's video id, not the song's. Two
  // consecutive mismatches = ad; two matches = song. The UI then
  // surfaces the player so YouTube's own Skip Ad button is tappable.
  // Nothing is blocked or hidden — the ad plays in full view.
  WebPlayer.prototype._checkAd = function () {
    try {
      if (!this.player || !this.player.getVideoData || !this._loadedVideoId) return;
      var d = this.player.getVideoData();
      var id = d && d.video_id;
      if (!id) return;
      var mismatch = id !== this._loadedVideoId;
      if (mismatch === this._adShowing) { this._adVotes = 0; return; }
      if (++this._adVotes >= 2) {
        this._adVotes = 0; this._adShowing = mismatch;
        this._emit('ad', { ad: mismatch });
      }
    } catch (e) {}
  };
  WebPlayer.prototype._applyQuality = function () {
    if (!this.player || !this.player.setPlaybackQuality) return;
    var q = this.quality === 'auto' ? 'default' : (this.quality === '1080p' ? 'hd1080' : this.quality === '720p' ? 'hd720' : this.quality === '360p' ? 'large' : 'small');
    try { this.player.setPlaybackQuality(q); } catch (e) {}
    try { this.player.setPlaybackRate(this.speed); } catch (e) {}
  };
  WebPlayer.prototype._onEnded = function () {
    // v1.24: end-of-song sleep timer — stop here instead of advancing.
    if (this.sleepEndOfSong) {
      this.sleepEndOfSong = false;
      this.pause();
      this._emit('sleep', { done: true });
      return;
    }
    if (this.repeat === 'one') { this.seekTo(0); this.resume(); return; }
    this.next();
  };

  // ---- JM bridge interface ----
  WebPlayer.prototype.play = function (videoId, meta) {
    meta = meta || {};
    if (!this.ready || !this.player || !this.player.loadVideoById) { this._pendingPlay = [videoId, meta]; return; }
    // v1.19: a different song than the one being resumed starts from 0 —
    // a stale resume position from the previous song must never carry over.
    // And a resume (same video, e.g. after a mode switch) must NOT emit a
    // 'track' event: the song has not changed, and 'track' rebuilds the Now
    // Playing screen, which destroys the iframe and recreates the player
    // again — a loop that left the video black and the position frozen.
    // Only a genuinely new song emits 'track' (the facade also emits one
    // for a fresh song, so the UI still updates).
    var isNew = videoId !== this._loadedVideoId;
    if (isNew) this._resumePos = 0;
    this.current = { videoId: videoId, title: meta.title || '', artist: meta.artist || '', album: meta.album || '' };
    // v1.19: a recreate (mode switch / screen rebuild) resumes at the
    // saved position, at the same second; a fresh song starts at 0.
    var start = (this._resumePos && isFinite(this._resumePos) && this._resumePos > 0) ? this._resumePos : 0;
    this._resumePos = 0;
    this._lastPos = start;
    this._loadedVideoId = videoId;
    if (start > 0) this.player.loadVideoById(videoId, start);
    else this.player.loadVideoById(videoId);
    // jm-v228: loadVideoById alone does not start playback in Chromium /
    // Electron when the player lives in the hidden holder — the video
    // stays UNSTARTED (time 0:00) even on a real tap. An explicit
    // playVideo() right after forces it to start.
    try { this.player.playVideo(); } catch (e) {}
    if (isNew) { this._emit('track', {}); this._updateMediaSession(); }
    this._armWatchdog(videoId);
    // Stream F (21): start resolving the next song in the queue now.
    var _nxt = this.queue[(this.index + 1) % this.queue.length];
    if (_nxt && _nxt.videoId && _nxt.videoId !== videoId) this.precache(_nxt.videoId);
    // jm-v247: do NOT claim playing until YT reports PLAYING — the UI
    // showed Pause over a stuck thumbnail. Buffering until then; the
    // watchdog flips to a custom tap-to-play cover if iOS blocked it.
    this._emit('state', { buffering: true });
  };
  WebPlayer.prototype._clearWatchdog = function () { if (this._watchdog) { clearTimeout(this._watchdog); this._watchdog = null; } };
  WebPlayer.prototype._armWatchdog = function (videoId) {
    var self = this; this._clearWatchdog();
    this._watchdog = setTimeout(function () {
      self._watchdog = null;
      if (self.current && self.current.videoId === videoId && self._state !== 1) {
        self._emit('state', { playing: false, blocked: true });
      }
    }, 3000);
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
  WebPlayer.prototype.resume = function () {
    if (!this.player || !this.player.playVideo) return;
    // jm-v247: called from a real tap (custom play cover / Play button).
    // If iOS left the video cued/unstarted, load+play inside this gesture.
    if ((this._state === -1 || this._state === 0) && this.current && this.player.loadVideoById) { // cued (5) is already loaded — playVideo below starts it
      try { this.player.loadVideoById(this.current.videoId, this._lastPos || 0); } catch (e) {}
      this._armWatchdog(this.current.videoId);
    }
    try { this.player.playVideo(); } catch (e) {}
  };
  WebPlayer.prototype.next = function () {
    if (!this.queue.length) return;
    if (this.shuffle && this.queue.length > 1) { var ni = this.index; while (ni === this.index) ni = Math.floor(Math.random() * this.queue.length); this.index = ni; }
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
  // v1.19: put the YouTube player in the right container WITHOUT moving
  // the iframe. Moving a YouTube iframe in the DOM reloads it — the video
  // goes black, playback stops, and the player API connection is lost, so
  // switching back to Audio never resumed (the position froze, e.g. at
  // 0:04, while the UI still showed Pause). Instead, when the player is
  // missing or in the wrong container, destroy it and create a fresh one
  // in the target container, loading the same video at the saved position
  // so the toggle resumes at the same second. When it is already in the
  // right container this is a no-op — no rebuild, no rebuffer.
  WebPlayer.prototype._ensurePlayerIn = function (target) {
    // jm-v247: no destroy/recreate/move ever (see _create). The player
    // lives permanently in #yt-holder; app.js positions that holder.
    if (!this.player) this._create();
  };
  WebPlayer.prototype.setSleepTimer = function (minutes) {
    var self = this;
    if (this.sleepTimerId) { clearTimeout(this.sleepTimerId); this.sleepTimerId = null; }
    // v1.24: minutes === -1 means "End of current song" — no timeout,
    // _onEnded stops the queue instead (see above).
    if (minutes === -1) { this.sleepEndOfSong = true; this.sleepUntil = 0; return; }
    this.sleepEndOfSong = false;
    if (minutes > 0) {
      this.sleepUntil = Date.now() + minutes * 60000;
      this.sleepTimerId = setTimeout(function () { self.pause(); self.sleepUntil = 0; self._emit('sleep', { done: true }); }, minutes * 60000);
    } else this.sleepUntil = 0;
  };
  // v1.24: the facade calls this directly (same flag as setSleepTimer(-1)).
  WebPlayer.prototype.setSleepEndOfSong = function (b) {
    this.sleepEndOfSong = !!b;
    if (b) { if (this.sleepTimerId) { clearTimeout(this.sleepTimerId); this.sleepTimerId = null; } this.sleepUntil = 0; }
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
  // Stream F (21): pre-cache the next song — preload its cover art and
  // warm up YouTube's public oEmbed endpoint for it, so the next track
  // resolves fast even in a dead zone. The IFrame player itself cannot
  // preload a second video (one player instance), so this warms
  // everything around it instead. Never throws; never touches playback.
  WebPlayer.prototype.precache = function (videoId) {
    if (!videoId || videoId === this._precachedId) return;
    this._precachedId = videoId;
    try {
      var img = new Image();
      img.src = 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg';
    } catch (e) {}
    try {
      fetch('https://www.youtube.com/oembed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + videoId) + '&format=json', { mode: 'cors' }).catch(function () {});
    } catch (e) {}
  };
  WebPlayer.prototype.playNext = function (videoId, title, artist, album) {
    if (!videoId) return;
    var at = this.index + 1;
    if (at < 0) at = 0;
    if (at > this.queue.length) at = this.queue.length;
    this.queue.splice(at, 0, { videoId: videoId, title: title || '', artist: artist || '', album: album || '' });
  };
  // Stream C: "Add to queue" on the web shim — append to the end of
  // the shim's own queue (player.js keeps the JS queue in sync).
  WebPlayer.prototype.addToQueue = function (videoId, title, artist, album) {
    if (!videoId) return;
    this.queue.push({ videoId: videoId, title: title || '', artist: artist || '', album: album || '' });
  };
  // Stream C: move one queue item from index `from` to index `to`
  // (the final position) in the shim's own queue. The current-song
  // pointer stays on the same song — same index math as the facade.
  WebPlayer.prototype.moveInQueue = function (from, to) {
    if (from == null || to == null || from < 0 || to < 0 || from >= this.queue.length || to >= this.queue.length || from === to) return;
    var item = this.queue.splice(from, 1)[0];
    this.queue.splice(to, 0, item);
    if (this.index === from) this.index = to;
    else if (from < this.index && to >= this.index) this.index--;
    else if (from > this.index && to <= this.index) this.index++;
  };
  // Stream C: autoplay — append similar songs to the end of the shim's
  // queue without playing them; the shim's _onEnded calls next() right
  // after the 'ended' event, which advances onto the first of them.
  WebPlayer.prototype.appendToQueue = function (list) {
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (e) { list = []; }
    }
    var self = this;
    (list || []).forEach(function (it) {
      if (!it) return;
      if (typeof it === 'string') self.queue.push({ videoId: it });
      else self.queue.push({ videoId: it.videoId, title: it.title || '', artist: it.artist || '', album: it.album || '' });
    });
  };
  // v1.21: the web app CAN check for new songs now — the Supabase Edge
  // Function 'youtube' calls YouTube server-side (a browser fetch is
  // blocked by YouTube with a 403 on the Origin header). Results come
  // back through the same 'searchNewSongs' event the native player uses.
  WebPlayer.prototype.searchNewSongs = function (artist) {
    var self = this;
    var cfg = window.JM_CONFIG || {};
    var url = (cfg.BACKEND_URL || '') + '/functions/v1/youtube';
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (cfg.SUPABASE_ANON_KEY || ''),
        'apikey': cfg.SUPABASE_ANON_KEY || ''
      },
      body: JSON.stringify({ action: 'search', query: artist || '', max: 20 })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d || d.error || !d.songs) {
        self.onEvent({ type: 'searchNewSongs', results: [], error: (d && d.error) || 'search failed' });
        return { error: (d && d.error) || 'search failed' };
      }
      var results = d.songs.map(function (s) {
        return {
          videoId: s.videoId, title: s.title, artist: s.channel || artist || '',
          thumb: 'https://i.ytimg.com/vi/' + s.videoId + '/hqdefault.jpg'
        };
      });
      self.onEvent({ type: 'searchNewSongs', results: results });
      return { ok: true };
    }).catch(function (e) {
      self.onEvent({ type: 'searchNewSongs', results: [], error: String(e && e.message || e) });
      return { error: String(e && e.message || e) };
    });
  };
  WebPlayer.prototype.download = function (videoId) { return Promise.resolve({ error: 'web: downloads are not available in the web app (iPhone/Safari limit)' }); };
  WebPlayer.prototype.getDownloadSize = function () { return Promise.resolve({ bytes: 0 }); };
  WebPlayer.prototype.clearCache = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.exportPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.importPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.getStreamSources = function () { return Promise.resolve({ sources: [] }); };
  WebPlayer.prototype.setStreamSource = function () {};

  window.JMWebPlayer = WebPlayer;
})();
