/* Jewish Music — voice search + voice control (Web Speech API).
   One recognition session per tap: listen once, take the transcript,
   then stop. Supported in Chrome / desktop browsers; NOT in the Android
   WebView (no SpeechRecognition there) — callers check isSupported()
   and HIDE the mic button when it is false, so there is never a dead
   mic button. Nothing here invents results: on error the caller is
   told the error kind ('not-allowed', 'no-speech', 'network') and
   shows a plain message instead. */
(function () {
  'use strict';

  function Rec() {
    if (typeof window === 'undefined') return null;
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function isSupported() { return !!Rec(); }

  // opts: { lang, onresult(transcript), onerror(kind), onend }
  // Returns the recognition object, or null when unsupported / start failed.
  function listen(opts) {
    opts = opts || {};
    var SR = Rec();
    if (!SR) return null;
    var r;
    try {
      r = new SR();
      r.lang = opts.lang || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      r.interimResults = false;
      r.maxAlternatives = 1;
      r.continuous = false;
      r.onresult = function (e) {
        var t = '';
        try { t = (e.results && e.results[0] && e.results[0][0] && e.results[0][0].transcript) || ''; } catch (err) {}
        if (opts.onresult) opts.onresult(t);
      };
      r.onerror = function (e) { if (opts.onerror) opts.onerror((e && e.error) || 'unknown'); };
      r.onend = function () { if (opts.onend) opts.onend(); };
      r.start();
    } catch (err) {
      if (opts.onerror) opts.onerror('start-failed');
      return null;
    }
    return r;
  }

  // Voice commands for playback (feature 35). Returns null when the
  // transcript is not a command the app knows.
  //   "play" / "resume"            -> play (resume what is loaded)
  //   "pause" / "stop"             -> pause
  //   "next" / "skip"              -> next song
  //   "previous" / "back"          -> previous song
  //   "play <song or singer>"      -> play-query, searched in the catalog
  function parseCommand(text) {
    var t = (text || '').trim().toLowerCase().replace(/[.,!?]+$/, '').replace(/\s+/g, ' ');
    if (!t) return null;
    if (t === 'pause' || t === 'stop' || t.indexOf('pause') === 0 || t.indexOf('stop') === 0) return { cmd: 'pause' };
    if (t === 'play' || t === 'resume' || t === 'continue' || t === 'play music' || t === 'play the music') return { cmd: 'play' };
    if (t === 'next' || t === 'skip' || t === 'next song' || t === 'play next' || t === 'skip this song') return { cmd: 'next' };
    if (t === 'previous' || t === 'back' || t === 'previous song' || t === 'play previous' || t === 'go back') return { cmd: 'prev' };
    var m = t.match(/^play\s+(.+)$/);
    if (m && m[1]) return { cmd: 'play-query', query: m[1].trim() };
    return null;
  }

  window.JMVoice = { isSupported: isSupported, listen: listen, parseCommand: parseCommand };
})();
