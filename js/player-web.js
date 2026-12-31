/* Jewish Music — WEB player shim (jm-v250: free stream-first, no ads).
   Used ONLY when window.JM (native Android bridge) is absent.
   Same interface as the native bridge.

   jm-v250: the iPhone/web app no longer plays through YouTube's embed
   first — that embed is where the ads (music AND video) came from.
   Instead it plays the direct stream in our OWN <audio>/<video>
   element, resolved for free through public Invidious/Piped instances
   (no home computer, no rented server, no Cloudflare):
     1. Audio: <audio> src = Invidious latest_version itag 140 (AAC),
        set immediately inside the tap; API resolve runs in parallel.
        <audio> keeps playing with the iPhone screen locked.
     2. Video: HLS manifest from the Invidious API (Safari plays HLS
        natively, muxed audio+video), else a progressive MP4 stream.
     3. Fallbacks, in order: resolved googlevideo URL -> Piped public
        instances (raced) -> the old YouTube embed (ads possible, but
        the song still plays). Embed is loaded lazily, only if needed.
   Tested 2026-12-30: yt.chocolatemoo53.com API 24/24 catalog songs,
   audio range 206; most other public instances were dead/blocked,
   so they are fallback-only and every failure falls through. */
(function () {
  'use strict';
  var YT_API = 'https://www.youtube.com/iframe_api';
  var INV_API = 'https://yt.chocolatemoo53.com';
  var INV_LATEST = ['https://yt.chocolatemoo53.com', 'https://inv.nadeko.net'];
  var PIPED_APIS = [
    'https://pipedapi.ducks.party',
    'https://api.piped.private.coffee',
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.nosebs.ru',
    'https://pipedapi.drgns.space',
    'https://pipedapi.darkness.services',
    'https://pipedapi.reallyaweso.me'
  ];

  function fetchJSON(url, timeoutMs) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 10000) : null;
    return fetch(url, { mode: 'cors', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (t) clearTimeout(t); if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .catch(function (e) { if (t) clearTimeout(t); throw e; });
  }

  function WebPlayer(onEvent) {
    this.onEvent = onEvent || function () {};
    this.queue = []; this.index = 0;
    this.mode = 'audio'; this.shuffle = false; this.repeat = 'off';
    this.speed = 1; this.quality = 'auto'; this.sleepUntil = 0; this.sleepTimerId = null;
    this.current = null; this._progressId = null;
    this._lastPos = 0; this._loadedVideoId = null; this._resumePos = 0;
    this.engine = 'stream'; // 'stream' (own element, no ads) | 'embed'
    this._wantPlay = false; this._gen = 0; this._fallbackStep = 0;
    this._resolved = {}; // videoId -> {audioUrl,hlsUrl,progUrl,at}
    this._resolving = {};
    this._precachedId = null;
    this._stallTimer = null; this._lastProgressAt = 0; this._lastProgressPos = -1;
    // Embed fallback state (lazy).
    this.player = null; this.ready = false; this._state = -1; this._watchdog = null;
    this._adShowing = false; this._adVotes = 0; this._pendingPlay = null;
    this._buildElements();
    this._setupMediaSession();
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  }

  WebPlayer.prototype._buildElements = function () {
    var holder = document.getElementById('yt-holder');
    if (!holder) { holder = document.createElement('div'); holder.id = 'yt-holder'; document.body.appendChild(holder); }
    this._holder = holder;
    var self = this;
    function make(tag, id) {
      var el = document.getElementById(id);
      if (!el) {
        el = document.createElement(tag); el.id = id;
        el.setAttribute('preload', 'auto');
        if (tag === 'video') {
          el.setAttribute('playsinline', ''); el.setAttribute('webkit-playsinline', '');
          el.style.cssText = 'width:100%;height:100%;display:block;background:#000;object-fit:contain';
        } else { el.style.display = 'none'; }
        holder.appendChild(el);
      }
      return el;
    }
    this._audio = make('audio', 'jm-audio');
    this._video = make('video', 'jm-video');
    [this._audio, this._video].forEach(function (el) {
      el.addEventListener('playing', function () { if (self._active() === el) self._onPlaying(); });
      el.addEventListener('pause', function () {
        if (self._active() === el && !el.ended) { self._emit('state', { playing: false }); self._msState('paused'); }
      });
      el.addEventListener('waiting', function () { if (self._active() === el) self._emit('state', { buffering: true }); });
      el.addEventListener('ended', function () {
        if (self._active() !== el) return;
        self._emit('state', { playing: false, ended: true }); self._stopProgress(); self._onEnded();
      });
      el.addEventListener('error', function () {
        if (self._active() === el && self.engine === 'stream' && el.getAttribute('src')) self._fallback('error');
      }, true);
      el.addEventListener('timeupdate', function () {
        if (self._active() === el && isFinite(el.currentTime) &&
            self.current && el.dataset.vid === self.current.videoId) self._lastPos = el.currentTime;
      });
    });
  };
  WebPlayer.prototype._active = function () { return this.mode === 'video' ? this._video : this._audio; };
  WebPlayer.prototype._other = function () { return this.mode === 'video' ? this._audio : this._video; };

  WebPlayer.prototype._setupMediaSession = function () {
    var self = this;
    try {
      if (!('mediaSession' in navigator) || !navigator.mediaSession) return;
      navigator.mediaSession.setActionHandler('play', function () { self.resume(); });
      navigator.mediaSession.setActionHandler('pause', function () { self.pause(); });
      navigator.mediaSession.setActionHandler('previoustrack', function () { self.prev(); });
      navigator.mediaSession.setActionHandler('nexttrack', function () { self.next(); });
      try { navigator.mediaSession.setActionHandler('seekto', function (d) { if (d && d.seekTime != null) self.seekTo(d.seekTime); }); } catch (e) {}
      try { navigator.mediaSession.setActionHandler('seekbackward', function () { self.seekTo(Math.max(0, self._pos() - 10)); }); } catch (e) {}
      try { navigator.mediaSession.setActionHandler('seekforward', function () { self.seekTo(self._pos() + 10); }); } catch (e) {}
    } catch (e) {}
  };
  WebPlayer.prototype._msState = function (s) {
    try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = s; } catch (e) {}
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
    } catch (e) {}
  };
  WebPlayer.prototype._emit = function (type, data) {
    var ev = Object.assign({ type: type }, data || {});
    if (type === 'track' && this.current) { ev.videoId = this.current.videoId; ev.title = this.current.title; ev.artist = this.current.artist; }
    this.onEvent(ev);
  };
  WebPlayer.prototype._pos = function () {
    if (this.engine === 'embed') {
      try { return (this.player && this.player.getCurrentTime) ? (this.player.getCurrentTime() || 0) : this._lastPos; } catch (e) { return this._lastPos; }
    }
    var el = this._active();
    return (el && isFinite(el.currentTime)) ? el.currentTime : this._lastPos;
  };
  WebPlayer.prototype._dur = function () {
    if (this.engine === 'embed') {
      try { return (this.player && this.player.getDuration) ? (this.player.getDuration() || 0) : 0; } catch (e) { return 0; }
    }
    var el = this._active();
    return (el && isFinite(el.duration)) ? el.duration : 0;
  };

  /* ---- free stream resolution ---- */
  WebPlayer.prototype._resolve = function (videoId) {
    var hit = this._resolved[videoId];
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return Promise.resolve(hit);
    if (this._resolving[videoId]) return this._resolving[videoId];
    var self = this;
    var p = fetchJSON(INV_API + '/api/v1/videos/' + encodeURIComponent(videoId), 14000)
      .then(function (j) {
        var af = j.adaptiveFormats || [];
        var aud = af.filter(function (f) { return /^audio\/mp4/.test(f.type || ''); })
          .sort(function (a, b) { return (parseInt(b.bitrate) || 0) - (parseInt(a.bitrate) || 0); })[0];
        var prog = (j.formatStreams || []).filter(function (f) { return /video\/mp4/.test(f.type || ''); })
          .sort(function (a, b) { return (parseInt(b.bitrate) || 0) - (parseInt(a.bitrate) || 0); })[0];
        var out = { audioUrl: aud && aud.url, hlsUrl: j.hlsUrl || null, progUrl: prog && prog.url, at: Date.now(), via: 'invidious' };
        if (!out.audioUrl && !out.hlsUrl && !out.progUrl) throw new Error('no formats');
        self._resolved[videoId] = out;
        return out;
      })
      .catch(function () { return self._resolvePiped(videoId); })
      .then(function (out) { delete self._resolving[videoId]; return out; },
            function (e) { delete self._resolving[videoId]; throw e; });
    this._resolving[videoId] = p;
    return p;
  };
  WebPlayer.prototype._resolvePiped = function (videoId) {
    var self = this;
    // Race the public Piped instances; first usable answer wins.
    return new Promise(function (resolve, reject) {
      var left = PIPED_APIS.length, done = false;
      PIPED_APIS.forEach(function (base) {
        fetchJSON(base + '/streams/' + encodeURIComponent(videoId), 9000).then(function (j) {
          if (done) return;
          var aud = (j.audioStreams || []).filter(function (s) { return /audio\/mp4/.test(s.mimeType || ''); })
            .sort(function (a, b) { return (b.bitrate || 0) - (a.bitrate || 0); })[0] ||
            (j.audioStreams || [])[0];
          var prog = (j.videoStreams || []).filter(function (s) { return !s.videoOnly && s.url; })
            .sort(function (a, b) { return (b.bitrate || 0) - (a.bitrate || 0); })[0];
          if (!aud && !prog && !j.hls) throw new Error('empty');
          done = true;
          var out = { audioUrl: aud && aud.url, hlsUrl: j.hls || null, progUrl: prog && prog.url, at: Date.now(), via: 'piped' };
          self._resolved[videoId] = out;
          resolve(out);
        }).catch(function () { if (--left === 0 && !done) reject(new Error('all piped failed')); });
      });
    });
  };
  // Direct stream URL for Chromecast (player.js getStreamUrl contract).
  WebPlayer.prototype.getStreamUrl = function (song) {
    var id = (song && song.videoId) || (this.current && this.current.videoId);
    if (!id) return Promise.resolve(null);
    return this._resolve(id).then(function (r) {
      return r.audioUrl ? { url: r.audioUrl, contentType: 'audio/mp4' } : null;
    }).catch(function () { return null; });
  };

  /* ---- playback core ---- */
  WebPlayer.prototype._onPlaying = function () {
    this._clearStall();
    if (this._adShowing) { this._adShowing = false; this._emit('ad', { ad: false }); }
    this._emit('state', { playing: true });
    this._msState('playing');
    this._startProgress();
  };
  WebPlayer.prototype._startProgress = function () {
    var self = this; this._stopProgress();
    this._progressId = setInterval(function () {
      var t = self._pos();
      if (isFinite(t) && t >= 0 && !self._adShowing) self._lastPos = t;
      if (self.engine === 'embed') self._checkAd();
      self._emit('progress', { position: t, duration: self._dur() });
      try {
        if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && self._dur() > 0) {
          navigator.mediaSession.setPositionState({ duration: self._dur(), position: Math.min(t, self._dur()), playbackRate: self.speed || 1 });
        }
      } catch (e) {}
    }, 500);
  };
  WebPlayer.prototype._stopProgress = function () { if (this._progressId) { clearInterval(this._progressId); this._progressId = null; } };
  WebPlayer.prototype._clearStall = function () { if (this._stallTimer) { clearTimeout(this._stallTimer); this._stallTimer = null; } };
  // If the stream has not started (or stops advancing) for a while,
  // walk the fallback chain instead of sitting on a spinner.
  WebPlayer.prototype._armStall = function (gen, ms) {
    var self = this; this._clearStall();
    var startPos = this._pos();
    this._stallTimer = setTimeout(function () {
      self._stallTimer = null;
      if (gen !== self._gen || !self._wantPlay || self.engine !== 'stream') return;
      var el = self._active();
      if (el && !el.paused && self._pos() > startPos + 0.5) return; // advancing fine
      self._fallback('stall');
    }, ms || 9000);
  };

  WebPlayer.prototype._setSrcAndPlay = function (el, url, startAt, gen) {
    var self = this;
    try { el.pause(); } catch (e) {}
    if (this.current) el.dataset.vid = this.current.videoId;
    el.src = url;
    el.playbackRate = this.speed || 1;
    var seek = function () {
      try { el.currentTime = startAt || 0; } catch (e) {}
      el.removeEventListener('loadedmetadata', seek);
    };
    el.addEventListener('loadedmetadata', seek);
    this._emit('state', { buffering: true });
    var pr = el.play();
    if (pr && pr.catch) pr.catch(function (err) {
      if (gen !== self._gen) return;
      if (err && err.name === 'NotAllowedError') {
        // iOS needs a tap: show our cover play button, keep the src.
        self._emit('state', { playing: false, blocked: true });
      }
      // Other rejections surface via the error/stall path.
    });
    this._armStall(gen, 9000);
  };

  WebPlayer.prototype._playStream = function (videoId, startAt, gen) {
    var self = this;
    this.engine = 'stream';
    if (this._holder) this._holder.dataset.engine = 'stream';
    try { if (this.player && this.player.pauseVideo) this.player.pauseVideo(); } catch (e) {}
    var el = this._active(), other = this._other();
    try { other.pause(); } catch (e) {}
    if (this.mode === 'audio') {
      // Immediate: direct AAC via the free instance, inside the tap.
      this._fallbackStep = 0;
      this._setSrcAndPlay(el, INV_LATEST[0] + '/latest_version?id=' + encodeURIComponent(videoId) + '&itag=140', startAt, gen);
      // Warm cache for video/fallback/next, delayed so it does not
      // compete with the stream that just started.
      setTimeout(function () { if (gen === self._gen) self._resolve(videoId).catch(function () {}); }, 4000);
    } else {
      this._fallbackStep = 0;
      this._emit('state', { buffering: true });
      this._resolve(videoId).then(function (r) {
        if (gen !== self._gen || !self._wantPlay) return;
        var canHls = el.canPlayType && el.canPlayType('application/vnd.apple.mpegurl');
        var url = (canHls && r.hlsUrl) ? r.hlsUrl : r.progUrl;
        if (!url) { self._playEmbed(videoId, startAt); return; } // desktop Chrome: no HLS, no progressive
        self._setSrcAndPlay(el, url, startAt, gen);
      }).catch(function () {
        if (gen !== self._gen) return;
        // Progressive MP4 straight from the instance, else embed.
        self._fallbackStep = 1;
        self._setSrcAndPlay(el, INV_LATEST[0] + '/latest_version?id=' + encodeURIComponent(videoId) + '&itag=22', startAt, gen);
      });
    }
  };

  // Fallback chain when a stream errors/stalls. Never loops forever:
  // step 0 direct -> 1 resolved URL -> 2 other instance/Piped -> 3 embed.
  WebPlayer.prototype._fallback = function (why) {
    if (!this.current || !this._wantPlay) return;
    var videoId = this.current.videoId, gen = this._gen, self = this;
    var startAt = Math.max(0, this._lastPos || 0);
    this._fallbackStep++;
    var el = this._active();
    if (this._fallbackStep === 1) {
      this._resolve(videoId).then(function (r) {
        if (gen !== self._gen) return;
        var canHls = el.canPlayType && el.canPlayType('application/vnd.apple.mpegurl');
        var url = self.mode === 'video'
          ? ((canHls && r.hlsUrl) ? r.hlsUrl : r.progUrl)
          : r.audioUrl;
        if (url) self._setSrcAndPlay(el, url, startAt, gen);
        else self._fallback('no-url');
      }).catch(function () { if (gen === self._gen) self._fallback('resolve-failed'); });
    } else if (this._fallbackStep === 2) {
      delete this._resolved[videoId];
      this._resolvePiped(videoId).then(function (r) {
        if (gen !== self._gen) return;
        var url = self.mode === 'video' ? (r.progUrl || r.hlsUrl) : r.audioUrl;
        if (url) self._setSrcAndPlay(el, url, startAt, gen);
        else self._fallback('no-piped-url');
      }).catch(function () {
        if (gen !== self._gen) return;
        if (self.mode === 'audio' && INV_LATEST[1]) {
          self._setSrcAndPlay(el, INV_LATEST[1] + '/latest_version?id=' + encodeURIComponent(videoId) + '&itag=140', startAt, gen);
        } else self._fallback('piped-failed');
      });
    } else {
      this._playEmbed(videoId, startAt);
    }
  };

  /* ---- YouTube embed: last-resort fallback only ---- */
  WebPlayer.prototype._loadAPI = function (cb) {
    var self = this;
    if (window.YT && window.YT.Player) { this._createEmbed(); if (cb) cb(); return; }
    if (!this._apiLoading) {
      this._apiLoading = true;
      var tag = document.createElement('script'); tag.src = YT_API;
      document.head.appendChild(tag);
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (prev) prev(); self._createEmbed(); };
    }
    if (cb) {
      var iv = setInterval(function () {
        if (self.ready) { clearInterval(iv); cb(); }
      }, 200);
      setTimeout(function () { clearInterval(iv); }, 15000);
    }
  };
  WebPlayer.prototype._createEmbed = function () {
    if (this.player) return;
    var self = this;
    var div = document.createElement('div'); div.id = 'yt-player';
    div.style.cssText = 'width:100%;height:100%';
    this._holder.appendChild(div);
    this.player = new YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, cc_load_policy: 0 },
      events: {
        onReady: function () {
          self.ready = true;
          if (self._pendingPlay) { var p = self._pendingPlay; self._pendingPlay = null; self._playEmbed(p[0], p[1]); }
        },
        onStateChange: function (e) {
          if (self.engine !== 'embed') return;
          var st = e.data; self._state = st;
          if (st === YT.PlayerState.PLAYING) { self._clearWatchdog(); self._onPlaying(); self._applyQuality(); }
          else if (st === YT.PlayerState.PAUSED) { self._emit('state', { playing: false }); self._stopProgress(); }
          else if (st === YT.PlayerState.ENDED) { self._emit('state', { playing: false, ended: true }); self._stopProgress(); self._onEnded(); }
          else if (st === YT.PlayerState.BUFFERING) { self._emit('state', { buffering: true }); }
          else if (st === YT.PlayerState.CUED || st === YT.PlayerState.UNSTARTED) { self._emit('state', { playing: false, cued: true }); }
        },
        onError: function () {
          if (self.engine !== 'embed') return;
          self._emit('error', { message: 'This video could not play. Trying the next one…' }); self.next();
        }
      }
    });
  };
  WebPlayer.prototype._playEmbed = function (videoId, startAt) {
    var self = this;
    this.engine = 'embed';
    if (this._holder) this._holder.dataset.engine = 'embed';
    try { this._audio.pause(); this._video.pause(); } catch (e) {}
    this._video.style.display = 'none';
    if (!this.ready || !this.player || !this.player.loadVideoById) {
      this._pendingPlay = [videoId, startAt || 0];
      this._loadAPI();
      this._emit('state', { buffering: true });
      return;
    }
    var yp = document.getElementById('yt-player');
    if (yp) yp.style.display = 'block';
    this._loadedVideoId = videoId;
    if (startAt > 0) this.player.loadVideoById(videoId, startAt);
    else this.player.loadVideoById(videoId);
    try { this.player.playVideo(); } catch (e) {}
    this._armWatchdog(videoId);
    this._emit('state', { buffering: true });
  };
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
  WebPlayer.prototype._ensurePlayerIn = function () { /* permanent holder; app.js positions it */ };

  WebPlayer.prototype._onEnded = function () {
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
  WebPlayer.prototype.play = function (videoId, meta, artist, album) {
    if (typeof meta === 'string') meta = { title: meta, artist: artist || '', album: album || '' };
    meta = meta || {};
    var isNew = videoId !== this._loadedVideoId;
    if (isNew) this._resumePos = 0;
    this.current = { videoId: videoId, title: meta.title || '', artist: meta.artist || '', album: meta.album || '' };
    var start = (this._resumePos && isFinite(this._resumePos) && this._resumePos > 0) ? this._resumePos : 0;
    this._resumePos = 0;
    this._lastPos = start;
    this._loadedVideoId = videoId;
    this._wantPlay = true;
    var gen = ++this._gen;
    this._video.style.display = this.mode === 'video' ? 'block' : 'none';
    var yp = document.getElementById('yt-player');
    if (yp) yp.style.display = 'none';
    this._playStream(videoId, start, gen);
    if (isNew) { this._emit('track', {}); this._updateMediaSession(); }
    var nxt = this.queue[(this.index + 1) % this.queue.length];
    if (nxt && nxt.videoId && nxt.videoId !== videoId) this.precache(nxt.videoId);
  };
  WebPlayer.prototype.playQueue = function (list, index) {
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (e) { list = []; }
    }
    this.queue = (list || []).map(function (it) { return typeof it === 'string' ? { videoId: it } : it; });
    this.index = index || 0;
    var cur = this.queue[this.index];
    if (cur) this.play(cur.videoId, cur);
    this._emit('queue', { queue: this.queue, index: this.index });
  };
  WebPlayer.prototype.pause = function () {
    this._wantPlay = false;
    this._clearStall();
    if (this.engine === 'embed') { if (this.player && this.player.pauseVideo) this.player.pauseVideo(); }
    else { try { this._active().pause(); } catch (e) {} }
    this._emit('state', { playing: false });
    this._msState('paused');
  };
  WebPlayer.prototype.resume = function () {
    if (!this.current) return;
    this._wantPlay = true;
    if (this.engine === 'embed') {
      if (!this.player || !this.player.playVideo) return;
      if ((this._state === -1 || this._state === 0) && this.player.loadVideoById) {
        try { this.player.loadVideoById(this.current.videoId, this._lastPos || 0); } catch (e) {}
        this._armWatchdog(this.current.videoId);
      }
      try { this.player.playVideo(); } catch (e) {}
      return;
    }
    var el = this._active(), self = this, gen = this._gen;
    if (!el.getAttribute('src')) { this.play(this.current.videoId, this.current); return; }
    var pr = el.play();
    if (pr && pr.catch) pr.catch(function () {
      // Src went stale (expired/blocked): re-resolve from scratch.
      if (gen === self._gen) self._fallback('resume-failed');
    });
    this._armStall(gen, 9000);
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
  WebPlayer.prototype.seekTo = function (sec) {
    this._lastPos = sec;
    if (this.engine === 'embed') { if (this.player && this.player.seekTo) this.player.seekTo(sec, true); }
    else { try { this._active().currentTime = sec; } catch (e) {} }
  };
  WebPlayer.prototype.setSpeed = function (s) {
    this.speed = s;
    try { this._audio.playbackRate = s; this._video.playbackRate = s; } catch (e) {}
    if (this.player && this.player.setPlaybackRate) { try { this.player.setPlaybackRate(s); } catch (e) {} }
  };
  WebPlayer.prototype.setVideoQuality = function (q) { this.quality = q; this._applyQuality(); };
  WebPlayer.prototype.setAudioVideo = function (mode) {
    if (mode === this.mode) { this._emit('mode', { mode: mode }); return; }
    var wasPlaying = this._wantPlay;
    var pos = this._pos();
    this.mode = mode;
    this._emit('mode', { mode: mode });
    if (!this.current) return;
    this._lastPos = pos;
    this._video.style.display = mode === 'video' ? 'block' : 'none';
    if (this.engine === 'embed') return; // embed holder repositioned by app.js
    // Switch element at the same second; audio element = locked-screen.
    var gen = ++this._gen;
    this._wantPlay = wasPlaying;
    if (wasPlaying) this._playStream(this.current.videoId, pos, gen);
    else {
      // Load paused at position so Play starts instantly.
      var el = this._active(), self = this;
      this._resolve(this.current.videoId).then(function (r) {
        if (gen !== self._gen) return;
        var canHls = el.canPlayType && el.canPlayType('application/vnd.apple.mpegurl');
        var url = mode === 'video' ? ((canHls && r.hlsUrl) ? r.hlsUrl : (r.progUrl || r.hlsUrl)) : r.audioUrl;
        if (url) { el.src = url; el.addEventListener('loadedmetadata', function h() { try { el.currentTime = pos; } catch (e) {} el.removeEventListener('loadedmetadata', h); }); }
      }).catch(function () {});
      try { this._other().pause(); } catch (e) {}
    }
  };
  WebPlayer.prototype.setSleepTimer = function (minutes) {
    var self = this;
    if (this.sleepTimerId) { clearTimeout(this.sleepTimerId); this.sleepTimerId = null; }
    if (minutes === -1) { this.sleepEndOfSong = true; this.sleepUntil = 0; return; }
    this.sleepEndOfSong = false;
    if (minutes > 0) {
      this.sleepUntil = Date.now() + minutes * 60000;
      this.sleepTimerId = setTimeout(function () { self.pause(); self.sleepUntil = 0; self._emit('sleep', { done: true }); }, minutes * 60000);
    } else this.sleepUntil = 0;
  };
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
  WebPlayer.prototype.precache = function (videoId) {
    if (!videoId || videoId === this._precachedId) return;
    this._precachedId = videoId;
    try { var img = new Image(); img.src = 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg'; } catch (e) {}
    // Warm the free resolver so the next song/video starts fast.
    this._resolve(videoId).catch(function () {});
  };
  WebPlayer.prototype.playNext = function (videoId, title, artist, album) {
    if (!videoId) return;
    var at = this.index + 1;
    if (at < 0) at = 0;
    if (at > this.queue.length) at = this.queue.length;
    this.queue.splice(at, 0, { videoId: videoId, title: title || '', artist: artist || '', album: album || '' });
  };
  WebPlayer.prototype.addToQueue = function (videoId, title, artist, album) {
    if (!videoId) return;
    this.queue.push({ videoId: videoId, title: title || '', artist: artist || '', album: album || '' });
  };
  WebPlayer.prototype.moveInQueue = function (from, to) {
    if (from == null || to == null || from < 0 || to < 0 || from >= this.queue.length || to >= this.queue.length || from === to) return;
    var item = this.queue.splice(from, 1)[0];
    this.queue.splice(to, 0, item);
    if (this.index === from) this.index = to;
    else if (from < this.index && to >= this.index) this.index--;
    else if (from > this.index && to <= this.index) this.index++;
  };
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
  WebPlayer.prototype.download = function (videoId) {
    // jm-v250: web can hand back the direct audio stream as a download.
    var self = this;
    return this._resolve(videoId).then(function (r) {
      if (!r.audioUrl) return { error: 'no stream found' };
      var a = document.createElement('a');
      a.href = r.audioUrl; a.download = (self.current && self.current.title) || videoId;
      document.body.appendChild(a); a.click(); a.remove();
      return { ok: true };
    }).catch(function () { return { error: 'download failed — try again' }; });
  };
  WebPlayer.prototype.getDownloadSize = function () { return Promise.resolve({ bytes: 0 }); };
  WebPlayer.prototype.clearCache = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.exportPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.importPlaylists = function () { return Promise.resolve({ ok: true }); };
  WebPlayer.prototype.getStreamSources = function () {
    return Promise.resolve({ sources: [{ id: 'free-stream', name: 'Free stream (no ads)' }, { id: 'embed', name: 'YouTube embed (fallback)' }] });
  };
  WebPlayer.prototype.setStreamSource = function () {};

  window.JMWebPlayer = WebPlayer;
})();
