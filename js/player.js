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
    } else if (ev.type === 'queue') {
      if (ev.queue) this.queue = ev.queue;
      if (typeof ev.index === 'number') this.index = ev.index;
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
      this.index = Math.max(0, queueList.indexOf(song));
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
    this.current = song; this.playing = true; this.position = 0; this.duration = song.duration || 0;
    this.store.recordPlay(song.videoId, false);
    this._notify({ type: 'track', videoId: song.videoId });
    this._notify({ type: 'state', playing: true });
  };
  Player.prototype.playMix = function (songs) {
    if (!songs || !songs.length) return;
    this.playSong(songs[0], songs);
  };
  // v1.11: save the ACTUAL audio/video file to the phone's Downloads folder
  // (real file, can be moved to an SD card). Native only — the web player
  // has no direct stream URL (YouTube IFrame API), so there it just says so.
  Player.prototype.saveFile = function (song, isVideo) {
    if (!song) return;
    if (this.native) {
      this._call('saveFile', [song.videoId, song.title || '', song.artist || '', !!isVideo]);
    } else {
      this._notify({ type: 'saveFile', status: 'error', message: 'Saving a file works in the Android app.' });
    }
  };
  Player.prototype.pause = function () { this.playing = false; this._call('pause'); this._notify({ type: 'state', playing: false }); };
  Player.prototype.resume = function () { this.playing = true; this._call('resume'); this._notify({ type: 'state', playing: true }); };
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
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
  };
  // v1.16: offline download. Native only — the web player has no direct
  // stream URL, so there it just says so. The native 'download' event
  // (done) is handled in app.js, which marks the song downloaded.
  Player.prototype.download = function (song) {
    if (!song) return;
    if (this.native) {
      this._call('download', [song.videoId]);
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
    this._notify({ type: 'queue', queue: this.queue, index: this.index });
    if (wasCurrent) {
      this._notify({ type: 'track', videoId: this.current.videoId });
      this._notify({ type: 'state', playing: true });
    }
    return true;
  };
  Player.prototype.setShuffle = function (b) { this.shuffle = !!b; this._call('setShuffle', [!!b]); this._notify({ type: 'shuffle', value: !!b }); };
  Player.prototype.setRepeat = function (r) { this.repeat = r; this._call('setRepeat', [r]); this._notify({ type: 'repeat', value: r }); };
  Player.prototype.stop = function () {
    this.pause(); this.current = null; this.playing = false; this.position = 0; this.duration = 0;
    this._notify({ type: 'stopped' });
  };

  window.JMPlayer = Player;
})();
