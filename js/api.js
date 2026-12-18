/* Jewish Music — Supabase backend API.
   Table/column names follow the migration (backend/supabase-migration.sql),
   which is the authority. Auth emails are <username>@jm-users.local.
   Profiles are created by a DB trigger on signup — never insert one.
   Sync lives in sync_docs (one data jsonb doc per user_id).
   Overlay rows: overlay_songs, hidden_songs, hidden_singers (name_norm),
   lyrics_edits. Curated: curated_playlists (title, items, sort_order, active).
   App settings: app_settings key/value (banner_text, banner_active,
   require_login). Activity: activity_log (actor, action, target, detail). */
(function () {
  'use strict';

  var EMAIL_DOMAIN = '@jm-users.local';

  function Api(store, catalog) {
    this.store = store;
    this.catalog = catalog;
    this._token = null; // session token captured at signin/signup (before store is set)
    this._refreshToken = null; // refresh_token — the access token lasts
    // 1 hour; without this the app silently loses the backend (the
    // Admin accounts list showed "No accounts loaded" because the
    // profiles fetch kept failing with an expired JWT).
    this._uid = null;   // auth user uuid, from the profiles row
    // v1.33: restore the tokens from the stored user on boot. The Api is
    // constructed fresh on every app open, so _token/_refreshToken were
    // always null after a restart — changePassword then failed with
    // "Not signed in" even though the user WAS signed in (stored
    // session), so a password change never saved and the old password
    // stayed live. That is why a new password kept failing at sign-in.
    var u0 = (store && store.get('user')) || null;
    if (u0) {
      if (u0.token) this._token = u0.token;
      if (u0.refreshToken) this._refreshToken = u0.refreshToken;
      // v1.34 (#5): restore the profile id too, so _getUid (and sync)
      // work immediately on boot without a username lookup.
      if (u0.id) this._uid = u0.id;
    }
    this._refreshing = null; // in-flight refresh promise (dedupe)
    this._refreshFail = null; // v1.36 (#33): why the last refresh failed —
    // 'missing' (no refresh token), 'invalid' (dead grant), 'network',
    // 'error' (other server failure), null (last refresh worked / none).
  }
  Api.prototype.base = function () { return (window.JM_CONFIG || {}).BACKEND_URL || ''; };
  Api.prototype.key = function () { return (window.JM_CONFIG || {}).SUPABASE_ANON_KEY || ''; };
  Api.prototype.connected = function () { return !!this.base() && !!this.key(); };

  Api.prototype._headers = function (anonOnly) {
    var u = (this.store && this.store.get('user')) || null;
    // Prefer the fresh token from the current sign-in over the stored
    // one: after a username change the stored user can be stale
    // ("shlomie") with an expired token, and the profile lookup inside
    // signin used that expired token and failed with "JWT expired"
    // even though the fresh sign-in had just succeeded.
    // v1.40 (jm-v213): anonOnly — for public reads (the overlay tables)
    // use ONLY the anon key. A signed-in user with an expired token
    // used to send that dead token, get 401, fail the refresh, and the
    // whole "Check now" refresh died with "Could not refresh" even
    // though the anon key reads these tables fine.
    var token = anonOnly ? this.key() : (this._token || (u && u.token) || this.key());
    return {
      'apikey': this.key(),
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
  };
  Api.prototype._req = function (method, path, body, extraPrefer, anonOnly) {
    var self = this;
    var headers = this._headers(anonOnly);
    if (extraPrefer) headers.Prefer = 'return=representation,' + extraPrefer;
    return fetch(this.base() + path, {
      method: method, headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) {
      return r.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = txt; }
        if (!r.ok) {
          // JWT expired (the access token lasts 1 hour): refresh once
          // and retry, so a stale sign-in does not silently break the
          // backend — this is what left the Admin accounts list empty.
          if (r.status === 401 && self._refreshToken && !anonOnly) {
            return self._refreshAccess().then(function (ok) {
              if (!ok) return { error: (data && (data.message || data.error_description)) || ('HTTP ' + r.status), _status: r.status, _code: (data && data.code) || '' };
              var h2 = self._headers(anonOnly);
              if (extraPrefer) h2.Prefer = 'return=representation,' + extraPrefer;
              return fetch(self.base() + path, {
                method: method, headers: h2,
                body: body === undefined ? undefined : JSON.stringify(body)
              }).then(function (r2) {
                return r2.text().then(function (txt2) {
                  var data2 = null;
                  try { data2 = txt2 ? JSON.parse(txt2) : null; } catch (e) { data2 = txt2; }
                  if (!r2.ok) {
                    var msg2 = (data2 && (data2.message || data2.error_description)) || ('HTTP ' + r2.status);
                    return { error: msg2, _status: r2.status, _code: (data2 && data2.code) || '' };
                  }
                  return data2;
                });
              });
            });
          }
          var msg = (data && (data.message || data.error_description)) || ('HTTP ' + r.status);
          return { error: msg, _status: r.status, _code: (data && data.code) || '' };
        }
        return data;
      });
    }).catch(function (e) { return { error: String(e && e.message || e) }; });
  };
  // Exchange the stored refresh_token for a fresh access_token and
  // persist both. Returns a promise of true/false. Deduplicated: if a
  // refresh is already in flight, concurrent callers share it.
  // v1.36 (#33): records WHY a refresh failed in _refreshFail. An
  // invalid_grant means the stored refresh token is dead — but a
  // background refresh must NEVER sign the user out on its own: the
  // token can be stale just because another origin refreshed first
  // (rotation), and clearing here signed him out on a normal morning
  // open (2026-12-02). So a failed refresh only records the failure
  // and returns false; the caller decides. The user stays signed in
  // locally and the next API call retries the refresh on demand.
  // A network failure never clears anything (an offline boot must not
  // sign the user out).
  // jm-v233: Admin (jm-admin/) and the regular web app share ONE
  // origin (jewish-music.github.io) and therefore one localStorage
  // store. Supabase ROTATES the refresh token on every refresh, so
  // whichever app refreshed last holds the only live token; the other
  // app's in-memory copy is dead. The old code refreshed with the
  // in-memory token first and, on invalid_grant, only checked the
  // native bridge copy (absent in the Admin PWA) — so Admin kept
  // presenting a rotated-out token and reported "sign-in expired"
  // even though a live token sat in localStorage. Read the freshest
  // stored user straight from localStorage (bypassing this instance's
  // possibly stale in-memory store) before every refresh.
  Api.prototype._freshStoredUser = function () {
    try {
      var raw = localStorage.getItem('jm-store-v1');
      if (!raw) return null;
      var data = JSON.parse(raw);
      return (data && data.user) || null;
    } catch (e) { return null; }
  };
  // Persist fresh tokens WITHOUT clobbering the shared store: merge
  // them into the freshest localStorage copy (another app instance may
  // have written newer data since this one loaded), stamp the save
  // time so instances can tell which session copy is newest, and
  // update this instance's in-memory user to match.
  Api.prototype._persistTokens = function () {
    var self = this;
    var now = Date.now();
    var u = (self.store && self.store.get('user')) || null;
    if (u) {
      u.token = self._token;
      if (self._refreshToken) u.refreshToken = self._refreshToken;
      u.sessionSavedAt = now;
    }
    try {
      var raw = localStorage.getItem('jm-store-v1');
      var data = raw ? JSON.parse(raw) : null;
      if (data && data.user && u && data.user.username === u.username) {
        data.user.token = self._token;
        if (self._refreshToken) data.user.refreshToken = self._refreshToken;
        data.user.sessionSavedAt = now;
        localStorage.setItem('jm-store-v1', JSON.stringify(data));
        try { localStorage.setItem('jm-store-v1.bak', JSON.stringify(data)); } catch (e2) {}
      } else if (self.store && u) {
        self.store.set('user', u);
      }
    } catch (e) {
      if (self.store && u) { try { self.store.set('user', u); } catch (e3) {} }
    }
    self._saveNative();
  };
  Api.prototype._refreshAccess = function () {
    var self = this;
    if (self._refreshing) return self._refreshing;
    // Candidate refresh tokens, freshest first: the shared
    // localStorage copy (another app may have refreshed since this
    // instance loaded), then in-memory, then the native bridge copy.
    // Try them in that order — a live token succeeds first and stale
    // ones are never presented (presenting a rotated-out token can
    // revoke the whole session family).
    var cands = [];
    function addCand(rt, savedAt) {
      if (!rt) return;
      for (var i = 0; i < cands.length; i++) if (cands[i].rt === rt) return;
      cands.push({ rt: rt, savedAt: savedAt || 0 });
    }
    var fresh = self._freshStoredUser();
    if (fresh) addCand(fresh.refreshToken, fresh.sessionSavedAt || fresh.savedAt);
    var stored = (self.store && self.store.get('user')) || null;
    if (stored) addCand(stored.refreshToken, stored.sessionSavedAt || stored.savedAt);
    addCand(self._refreshToken, 0);
    try {
      if (typeof window !== 'undefined' && window.JM && typeof window.JM.getSession === 'function') {
        var sj = window.JM.getSession();
        if (sj) { var su = JSON.parse(sj); if (su) addCand(su.refreshToken, su.sessionSavedAt || su.savedAt); }
      }
    } catch (e) {}
    cands.sort(function (a, b) { return b.savedAt - a.savedAt; });
    if (!cands.length) { self._refreshFail = 'missing'; return Promise.resolve(false); }
    var attempt = function (idx) {
      var rt = cands[idx].rt;
      return fetch(self.base() + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { 'apikey': self.key(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rt })
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok || !j.access_token) {
            var invalid = (r.status === 400) && (j.error === 'invalid_grant' || j.error_code === 'invalid_grant' || /invalid_grant/i.test(j.error_description || ''));
            if (invalid && idx + 1 < cands.length) return attempt(idx + 1);
            self._refreshFail = invalid ? 'invalid' : 'error';
            return false;
          }
          self._refreshFail = null;
          self._token = j.access_token;
          if (j.refresh_token) self._refreshToken = j.refresh_token;
          else self._refreshToken = rt;
          self._persistTokens();
          return true;
        });
      }).catch(function () { self._refreshFail = 'network'; return false; });
    };
    self._refreshing = attempt(0).then(function (ok) {
      self._refreshing = null;
      return ok;
    });
    return self._refreshing;
  };
  // v1.36 (#28/#32/#35): persist the stored user to the native session
  // copy (SharedPreferences — origin-independent), with the device id
  // and a save time attached, so the device id survives origin flips
  // and the boot reconcile can tell which copy is newer. Guarded: no
  // bridge on web/PC. Pass nothing to clear it (sign-out).
  Api.prototype._saveNative = function (user) {
    var self = this;
    try {
      if (typeof window === 'undefined' || !window.JM || typeof window.JM.saveSession !== 'function') return;
      if (user === null) { window.JM.saveSession(''); return; }
      var u = user || ((self.store && self.store.get('user')) || null);
      if (!u) return;
      var copy = {};
      Object.keys(u).forEach(function (k) { copy[k] = u[k]; });
      var d = null;
      try { d = self._deviceId(); } catch (e) {}
      if (d) copy.deviceId = d;
      copy.savedAt = Date.now();
      window.JM.saveSession(JSON.stringify(copy));
    } catch (e) {}
  };
  // v1.36 (#33): the session is definitively dead (refresh token
  // invalid — revoked, rotated out, or invalidated by a password
  // reset). Clear it everywhere — in-memory, localStorage and native —
  // and tell the app, which toasts and routes to sign-in. NOTE: this
  // is NO LONGER called from a background refresh — a failed refresh
  // at boot signed him out on a normal morning open (2026-12-02), so
  // only an explicit sign-out clears the session now. Kept for that
  // explicit use. Never called for a network/transient failure.
  Api.prototype._handleDeadSession = function () {
    var self = this;
    self._token = null; self._refreshToken = null; self._uid = null;
    try { if (self.store) self.store.set('user', null); } catch (e) {}
    try { if (typeof window !== 'undefined' && window.JM && typeof window.JM.saveSession === 'function') window.JM.saveSession(''); } catch (e2) {}
    try { if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new CustomEvent('jm-session-expired')); } catch (e3) {}
  };
  // v1.36 (#33): validate a restored session on boot. True when the
  // access token is still valid or a refresh succeeds. False when the
  // session could not be renewed — but a failed renewal NEVER clears
  // the session or signs the user out (see _refreshAccess): the token
  // can be stale just because another origin refreshed first, and
  // clearing on a normal morning open signed him out (2026-12-02).
  // The user stays signed in locally; the next API call retries the
  // refresh on demand, and only an explicit sign-out clears anything.
  Api.prototype.validateSession = function () {
    var self = this;
    var u = (self.store && self.store.get('user')) || null;
    if (!u || !u.token) return Promise.resolve(false);
    // Read the access token expiry (no signature check — only used to
    // decide whether a refresh attempt is needed at all).
    var expMs = 0;
    try {
      var parts = String(u.token).split('.');
      if (parts.length === 3) {
        var payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload && payload.exp) expMs = payload.exp * 1000;
      }
    } catch (e) {}
    // jm-v226: refresh EARLY — the old code only refreshed when the
    // token had under 60 seconds left, so a token that expired while
    // the app sat closed (or between calls) died and the refresh token
    // could already be stale too. Refresh when under 30 minutes are
    // left, so the sign-in stays alive as long as the app is opened
    // regularly. The user should stay signed in for good unless he
    // signs out.
    if (expMs && expMs > Date.now() + 1800000) return Promise.resolve(true);
    return self._refreshAccess().then(function (ok) {
      if (ok) return true;
      if (self._refreshFail === 'invalid') return false; // already cleared
      if (self._refreshFail === 'missing') {
        // No refresh token to renew with — see if the access token still
        // works (a profile fetch). A network failure must not clear the
        // session, so only clear when we are definitely online.
        return self._getUid().then(function (uid) {
          if (uid) return true;
          var online = true;
          try { online = (typeof navigator === 'undefined' || navigator.onLine !== false); } catch (e2) {}
          if (!online) return true;
          return false;
        });
      }
      return true; // network / transient — leave the session alone
    });
  };
  // POST to the admin Edge Function (privileged actions, service-role key inside).
  // jm-v234: do NOT route this through _req. _req sends apikey + Prefer
  // headers, but the deployed admin-api function's CORS reply only allows
  // "Authorization, Content-Type" (verified live 2026-12-18: OPTIONS
  // returns exactly that), so the browser preflight fails and the fetch
  // never reaches the server — that is why the jm-v233 list_users
  // fallback still showed "Could not load accounts" for a real admin
  // session even though the function itself is deployed and correct.
  // Send only Authorization + Content-Type (both allowed; verified live
  // that an auth-only call reaches the function — the gateway does not
  // require the apikey header when a Bearer token is present).
  Api.prototype._fn = function (action, body) {
    var self = this;
    var b = body || {};
    b.action = action;
    var attempt = function (retried) {
      var u = (self.store && self.store.get('user')) || null;
      var token = self._token || (u && u.token) || self.key();
      return fetch(self.base() + '/functions/v1/admin-api', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(b)
      }).then(function (r) {
        return r.text().then(function (txt) {
          var data = null;
          try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = txt; }
          if (!r.ok) {
            if (r.status === 401 && !retried) { // jm-v235: refresh reads stored candidates; in-memory copy may be null/stale
              return self._refreshAccess().then(function (ok) {
                if (!ok) return { error: (data && (data.message || data.error)) || ('HTTP ' + r.status), _status: r.status, _code: (data && (data.code || data.error)) || '', _refreshFail: self._refreshFail || '' };
                return attempt(true);
              });
            }
            return { error: (data && (data.message || data.error)) || ('HTTP ' + r.status), _status: r.status, _code: (data && (data.code || data.error)) || '' };
          }
          return data;
        });
      }).catch(function (e) { return { error: String(e && e.message || e), _status: 0, _code: 'fetch_failed' }; });
    };
    return attempt(false);
  };
  // Best-effort activity log (server ignores failures; never blocks the UI).
  Api.prototype._log = function (action, target, detail) {
    var u = (this.store && this.store.get('user')) || null;
    if (!u || !u.token) return Promise.resolve();
    this._req('POST', '/rest/v1/rpc/log_activity', {
      p_action: action, p_target: target || '', p_detail: detail || ''
    }).then(function () {});
    return Promise.resolve();
  };
  // Resolve the signed-in user's uuid (profiles.id). Cached on the instance.
  Api.prototype._getUid = function () {
    var self = this;
    if (self._uid) return Promise.resolve(self._uid);
    var u = (self.store && self.store.get('user')) || null;
    if (!u) return Promise.resolve(null);
    // v1.34 (#5): the stored user carries the profile id (signin returns
    // it) — use it directly instead of a username lookup, which failed
    // when the stored name was not the canonical one ("Shloime").
    if (u.id) { self._uid = u.id; return Promise.resolve(self._uid); }
    return self._req('GET', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u.username) + '&select=id')
      .then(function (rows) {
        if (rows && rows.length && rows[0].id) { self._uid = rows[0].id; return self._uid; }
        return null;
      });
  };

  Api.prototype._deviceId = function () {
    // v1.36 (#28): the device id must be stable per PHYSICAL phone, but
    // localStorage is per-origin — file:// and https:// minted different
    // ids for the same phone, so one phone registered as two devices.
    // The native session copy is origin-independent and carries the
    // device id (see _saveNative); the store restore seeds it into the
    // deviceId key, and the stored user can carry it too. Prefer those
    // before minting a new one.
    var d = this.store.get('deviceId');
    if (!d) {
      var u = (this.store && this.store.get('user')) || null;
      if (u && u.deviceId) d = u.deviceId;
    }
    if (!d) {
      d = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      this.store.set('deviceId', d);
    }
    return d;
  };
  // v1.36 (#27): a device-row delete that failed at sign-out (offline)
  // is stashed in the store and retried here — on the next sign-in or
  // boot — so a failed cleanup does not leak the row forever.
  Api.prototype._flushPendingDeviceCleanup = function () {
    var self = this;
    var p = (self.store && self.store.get('pendingDeviceCleanup')) || null;
    if (!p || !p.user_id || !p.device_id) return Promise.resolve(false);
    return self._req('DELETE', '/rest/v1/devices?user_id=eq.' + encodeURIComponent(p.user_id) +
      '&device_id=eq.' + encodeURIComponent(p.device_id)).then(function (r) {
        if (r && r.error) return false;
        self.store.set('pendingDeviceCleanup', null);
        return true;
      }).catch(function () { return false; });
  };

  /* ---------- auth ---------- */

  Api.prototype.signup = function (u, p) {
    var self = this;
    if (!self.connected()) return Promise.resolve({ error: 'Backend not connected yet' });
    // Trim both: a phone keyboard easily leaves a trailing space in the
    // password field (invisible on screen) and that space makes the
    // password wrong — 'Invalid login credentials' with the right password.
    // Lowercase the username too (see signin): "Shloime" must not make a
    // different account from "shloime".
    u = (u || '').trim().toLowerCase(); p = (p || '').trim();
    // jm-v223: sign-up allowlist. Only a name Shloime added in the Admin
    // Panel (table public.allowed_users) can create an account. If the
    // table is not set up yet (he has not run the SQL), the check errors
    // and sign-up stays open so nothing breaks before setup.
    return self._req('GET', '/rest/v1/allowed_users?username=eq.' + encodeURIComponent(u) + '&select=username', undefined, undefined, true).then(function (rows) {
      if (rows && !rows.error) {
        var allowed = Array.isArray(rows) && rows.length > 0;
        if (!allowed) return { error: 'This name is not on the list yet — ask Shloime to add you first.' };
      }
      return self._doSignup(u, p);
    });
  };
  Api.prototype._doSignup = function (u, p) {
    var self = this;
    return fetch(self.base() + '/auth/v1/signup', {
      method: 'POST',
      headers: { 'apikey': self.key(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u + EMAIL_DOMAIN, password: p })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) return { error: j.msg || j.error_description || j.message || 'Sign-up failed' };
        var token = j.access_token || (j.session && j.session.access_token);
        if (token) self._token = token;
        // v1.36 (#26): assign unconditionally (|| null), like signin —
        // the old conditional left a previous account's refresh token
        // in place when the signup response carried no session.
        self._refreshToken = j.refresh_token || (j.session && j.session.refresh_token) || null;
        // v1.36 (#36): register the device and return the full user
        // shape (id, locks, maxDevices) like signin. The old code
        // returned a bare {username, isAdmin:false} with no id, so a
        // sign-out after a signup could never clean up a device row and
        // max_devices was never enforced until the first fresh sign-in.
        // The profile row is created by a DB trigger — if it is not
        // visible yet, fall back to the minimal shape, never fail signup.
        return self._req('GET', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u) +
          '&select=id,username,role,disabled,max_devices,locks').then(function (rows) {
          var prof = (rows && !rows.error && rows[0]) || null;
          var locks = (prof && prof.locks) || {};
          var user = {
            username: (prof && prof.username) || u, isAdmin: (prof && prof.role === 'admin') || false,
            locks: { videos: !!locks.videos, womenVoices: !!locks.women, downloads: !!locks.downloads },
            maxDevices: (prof && prof.max_devices) || 0, id: (prof && prof.id) || null
          };
          if (prof) self._uid = prof.id;
          return self._req('POST', '/rest/v1/rpc/register_device', {
            p_device_id: self._deviceId(),
            p_device_label: 'Android',
            p_user_agent: (navigator && navigator.userAgent) || ''
          }).then(function (reg) {
            if (reg && reg.ok === false && reg.reason === 'max_devices_reached') {
              return { error: 'Too many devices signed in for this account (max ' + (reg.max_devices || user.maxDevices || '?') + '). Ask the admin.' };
            }
            self._log('signup', u, 'Signed up.');
            return { token: token, refreshToken: self._refreshToken, user: user };
          });
        });
      });
    }).catch(function (e) { return { error: String(e && e.message || e) }; });
  };

  Api.prototype.changePassword = function (newPass) {
    var self = this;
    // v1.33: fall back to the stored user token (the constructor restores
    // it on boot, but be safe if this Api was built before a sign-in).
    // If the stored access token is expired the PUT comes back 401 —
    // refresh once and retry, so changing the password works even hours
    // after the last sign-in.
    var tok = self._token || (((self.store && self.store.get('user')) || {}).token);
    if (!tok) return Promise.resolve({ error: 'Not signed in' });
    newPass = (newPass || '').trim();
    var put = function (t) {
      return fetch(self.base() + '/auth/v1/user', {
        method: 'PUT',
        headers: { 'apikey': self.key(), 'Authorization': 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPass })
      }).then(function (r) {
        return r.json().then(function (j) {
          if (r.status === 401) return { _retry401: true, error: j.msg || j.error_description || j.message || 'Could not change password' };
          if (!r.ok) return { error: j.msg || j.error_description || j.message || 'Could not change password' };
          return { ok: true, _j: j };
        });
      });
    };
    return put(tok).then(function (res) {
      if (!res._retry401) return self._afterPasswordChange(res);
      return self._refreshAccess().then(function (ok) {
        if (!ok || !self._token) return { error: res.error };
        return put(self._token).then(function (res2) { return self._afterPasswordChange(res2); });
      });
    }).catch(function (e) { return { error: String(e && e.message || e) }; });
  };
  // v1.36 (#35): a password change can rotate the session — persist any
  // tokens the server returned (stored user + native copy); if it
  // returned none, force a refresh and re-save, so the native + stored
  // copies never keep pre-change dead tokens.
  Api.prototype._afterPasswordChange = function (res) {
    var self = this;
    if (!res || !res.ok) return res;
    var j = res._j || {};
    var nt = j.access_token || (j.session && j.session.access_token) || null;
    var nrt = j.refresh_token || (j.session && j.session.refresh_token) || null;
    if (nt) {
      self._token = nt;
      if (nrt) self._refreshToken = nrt;
      var u = (self.store && self.store.get('user')) || null;
      if (u) {
        u.token = nt;
        if (nrt) u.refreshToken = nrt;
        self.store.set('user', u);
      }
      self._saveNative();
      return { ok: true };
    }
    return self._refreshAccess().then(function () {
      self._saveNative();
      return { ok: true };
    });
  };

  Api.prototype.signin = function (u, p) {
    var self = this;
    if (!self.connected()) return Promise.resolve({ error: 'Backend not connected yet' });
    // Trim both (see signup): a trailing space from the phone keyboard
    // in the password field is invisible but makes the password wrong.
    // Lowercase the username too: typing "Shloime" made the email
    // "Shloime@jm-users.local", which does not match the account
    // "shloime@jm-users.local" — so sign-in failed even with the
    // right password.
    u = (u || '').trim().toLowerCase(); p = (p || '').trim();
    return fetch(self.base() + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { 'apikey': self.key(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u + EMAIL_DOMAIN, password: p })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) return { error: j.msg || j.error_description || j.message || 'Wrong username or password' };
        var token = j.access_token || (j.session && j.session.access_token);
        if (!token) return { error: 'Sign-in failed (no session)' };
        self._token = token;
        // Keep the refresh token: the access token lasts 1 hour, and
        // without the refresh token the app cannot renew it — every
        // backend call then fails with an expired JWT (this is what
        // left the Admin accounts list empty hours after sign-in).
        self._refreshToken = j.refresh_token || (j.session && j.session.refresh_token) || null;
        // Load the profile row (role / disabled / locks / max_devices).
        return self._req('GET', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u) +
          '&select=id,username,role,disabled,max_devices,locks').then(function (rows) {
          if (rows && rows.error) return { error: rows.error };
          var prof = (rows && rows[0]) || null;
          if (!prof) return { error: 'Account not found. Ask the admin.' };
          if (prof.disabled) return { error: 'This account is disabled. Ask the admin.' };
          self._uid = prof.id;
          var locks = prof.locks || {};
          var user = {
            username: prof.username, isAdmin: prof.role === 'admin',
            locks: { videos: !!locks.videos, womenVoices: !!locks.women, downloads: !!locks.downloads },
            maxDevices: prof.max_devices || 0, id: prof.id
          };
          // Register this device (enforces max_devices) and log the sign-in.
          return self._req('POST', '/rest/v1/rpc/register_device', {
            p_device_id: self._deviceId(),
            p_device_label: 'Android',
            p_user_agent: (navigator && navigator.userAgent) || ''
          }).then(function (reg) {
            if (reg && reg.ok === false && reg.reason === 'max_devices_reached') {
              return { error: 'Too many devices signed in for this account (max ' + (reg.max_devices || prof.max_devices || '?') + '). Ask the admin.' };
            }
            self._log('signin', u, 'Signed in.');
            return { token: token, refreshToken: self._refreshToken, user: user };
          });
        });
      });
    }).catch(function (e) { return { error: String(e && e.message || e) }; });
  };

  Api.prototype.signout = function () {
    var self = this;
    var u = (this.store && this.store.get('user')) || null;
    var did = this.store.get('deviceId');
    // v1.36 (#27): use the STORED profile id for the device DELETE —
    // self._uid is null after a restart (only a fresh signin sets it),
    // so the old guard skipped the DELETE and the device row leaked
    // forever. Fall back to a lookup when the stored user has no id
    // (sign-ins from before #5).
    var uid = (u && u.id) || self._uid || null;
    var uidP = uid ? Promise.resolve(uid) : self._getUid();
    var deviceRowLeft = false;
    var done = uidP.then(function (resolvedUid) {
      if (resolvedUid && u && u.token && did) {
        return self._req('DELETE', '/rest/v1/devices?user_id=eq.' + encodeURIComponent(resolvedUid) +
          '&device_id=eq.' + encodeURIComponent(did)).then(function (r) {
            if (r && r.error) {
              deviceRowLeft = true;
              // Stash it for a retry on the next sign-in/boot instead
              // of leaking the row silently.
              try { self.store.set('pendingDeviceCleanup', { user_id: resolvedUid, device_id: did }); } catch (e) {}
            } else {
              try { self.store.set('pendingDeviceCleanup', null); } catch (e2) {}
            }
          }).catch(function () {
            deviceRowLeft = true;
            try { self.store.set('pendingDeviceCleanup', { user_id: resolvedUid, device_id: did }); } catch (e3) {}
          });
      }
      return null;
    });
    if (u && u.token) {
      done = done.then(function () {
        return fetch(self.base() + '/auth/v1/logout', {
          method: 'POST',
          headers: { 'apikey': self.key(), 'Authorization': 'Bearer ' + u.token }
        }).catch(function () {});
      });
    }
    // v1.36 (#26): clear the refresh token too — the old code kept it,
    // so a later 401 minted the PREVIOUS account's access token into
    // the NEXT account's stored user.
    self._token = null; self._refreshToken = null; self._uid = null;
    // v1.36 (#30): clear the native session copy HERE, not only in
    // app.js — any caller of api.signout() used to leave the
    // SharedPreferences copy intact, so the next boot resurrected the
    // signed-out user.
    try { if (typeof window !== 'undefined' && window.JM && typeof window.JM.saveSession === 'function') window.JM.saveSession(''); } catch (e) {}
    return done.then(function () { return deviceRowLeft ? { ok: true, deviceRowLeft: true } : { ok: true }; });
  };

  /* ---------- sync ---------- */

  Api.prototype.syncGet = function () {
    var self = this;
    return self._getUid().then(function (uid) {
      if (!uid) return { error: 'Not signed in' };
      return self._req('GET', '/rest/v1/sync_docs?user_id=eq.' + encodeURIComponent(uid) + '&select=data')
        .then(function (rows) {
          // v1.34 (#1): propagate a backend/network error instead of
          // returning {} — the boot sync must be able to tell "the pull
          // failed" (do NOT push) from "no server doc yet" (empty, safe).
          // Both existing callers already check for .error.
          if (!rows) return {};
          if (rows.error) return { error: rows.error };
          if (!rows.length) return {};
          return rows[0].data || {};
        });
    });
  };

  Api.prototype.syncPush = function () {
    var self = this;
    var s = self.store.data;
    return self._getUid().then(function (uid) {
      if (!uid) return { error: 'Not signed in' };
      // v1.24 (Task H): the sync doc now carries history too (sliced to
      // 500 before push) and the theme, so a sign-in on another device
      // restores them. Stream H: it also carries the Up Next queue
      // (store key `queue`, owned by Stream C — read here, never
      // redefined), sliced to 200, so phone and PC share the queue.
      // v1.35 (#11): the doc carries the rest of the library too — taste
      // data, hidden lists, downloads, PIN and the other preferences —
      // so a reinstall or a second device does not lose them.
      // v1.35 (#14): favoritesRemoved tombstones, so an unfavorite
      // propagates instead of resurrecting on the next merge.
      var doc = {
        playlists: s.playlists || [], favorites: s.favorites || {},
        favoritesRemoved: s.favoritesRemoved || {},
        history: (s.history || []).slice(0, 500),
        queue: (s.queue || []).slice(0, 200),
        settings: {
          voiceFilter: s.voiceFilter, blockVideos: s.blockVideos,
          eqPreset: s.eqPreset, theme: s.theme || 'gold',
          settingsUpdatedAt: s.settingsUpdatedAt || 0
        },
        songRatings: s.songRatings || {}, tasteBans: s.tasteBans || {},
        excludedFromTaste: s.excludedFromTaste || {},
        hiddenSongs: s.hiddenSongs || {}, hiddenArtists: s.hiddenArtists || {},
        downloads: s.downloads || {}, pin: s.pin || '',
        privateSession: !!s.privateSession,
        recentSearches: (s.recentSearches || []).slice(0, 8),
        listSort: s.listSort || 'default', listLayout: s.listLayout || '',
        eqBands: s.eqBands || [0, 0, 0, 0, 0],
        playbackSpeed: s.playbackSpeed || 1,
        songFlags: s.songFlags || {}
      };
      // Payload guard: 512 KB cap. History and queue are droppable (they
      // regrow from use); playlists, favorites and the rest are NEVER
      // cut — cutting them silently would delete the user's library
      // from the server. If the doc is still over the cap with only
      // those left, fail closed (the server keeps its copy, local stays
      // dirty) and say so, instead of pushing a cut doc.
      var MAX_SYNC_BYTES = 512 * 1024;
      var dropped = [];
      while (JSON.stringify(doc).length > MAX_SYNC_BYTES && doc.history.length) {
        doc.history = doc.history.slice(0, Math.floor(doc.history.length / 2));
      }
      if (doc.history.length < (s.history || []).length) dropped.push('history');
      // Stream H: last resort only (a 200-item queue is ~3 KB) — halve
      // the queue before the push can blow up the row.
      while (JSON.stringify(doc).length > MAX_SYNC_BYTES && doc.queue.length) {
        doc.queue = doc.queue.slice(0, Math.floor(doc.queue.length / 2));
      }
      if (doc.queue.length < (s.queue || []).length) dropped.push('queue');
      if (JSON.stringify(doc).length > MAX_SYNC_BYTES) {
        return { error: 'Sync library too large to upload' };
      }
      return self._req('POST', '/rest/v1/sync_docs?on_conflict=user_id',
        { user_id: uid, data: doc }, 'resolution=merge-duplicates')
        .then(function (r) {
          if (r && r.error) return r;
          if (dropped.length) return { ok: true, dropped: dropped.join('+') };
          return r;
        });
    });
  };

  /* ---------- overlay (admin content pushed to every device) ---------- */

  Api.prototype.overlay = function () {
    var self = this;
    if (!self.connected()) return Promise.resolve(null);
    // v1.40 (jm-v213): these tables are public (anon-readable) — pass
    // anonOnly so a signed-in user with an expired token does not kill
    // the whole refresh. See _headers.
    return Promise.all([
      self._req('GET', '/rest/v1/overlay_songs?select=video_id,title,singer,album,kind&order=created_at', undefined, undefined, true),
      self._req('GET', '/rest/v1/hidden_songs?select=video_id', undefined, undefined, true),
      self._req('GET', '/rest/v1/hidden_singers?select=name_norm,name', undefined, undefined, true),
      self._req('GET', '/rest/v1/lyrics_edits?select=video_id,lyrics', undefined, undefined, true),
      self._req('GET', '/rest/v1/curated_playlists?select=id,title,description,items,sort_order&active=eq.true&order=sort_order', undefined, undefined, true),
      self._req('GET', '/rest/v1/app_settings?key=in.(banner_text,banner_active,require_login)&select=key,value', undefined, undefined, true)
    ]).then(function (res) {
      // v1.35 (#8): a failed request must fail the WHOLE overlay (like
      // adminUsers already does) — the old code treated a failure as an
      // empty list, so one flaky fetch wiped the local curated playlists,
      // banner and hidden maps and flipped Require Login off.
      for (var i = 0; i < res.length; i++) {
        if (!res[i] || res[i].error || !Array.isArray(res[i])) return null;
      }
      var songs = res[0], hs = res[1], ha = res[2],
        le = res[3], cur = res[4], st = res[5];
      var hiddenSongs = {}, hiddenArtists = {}, editedLyrics = {};
      hs.forEach(function (r) { if (r.video_id) hiddenSongs[r.video_id] = true; });
      ha.forEach(function (r) { if (r.name_norm) hiddenArtists[r.name_norm] = true; });
      le.forEach(function (r) { if (r.video_id) editedLyrics[r.video_id] = r.lyrics; });
      var settings = {};
      st.forEach(function (r) { settings[r.key] = r.value; });
      return {
        hiddenSongs: hiddenSongs, hiddenArtists: hiddenArtists, editedLyrics: editedLyrics,
        banner: settings.banner_active === 'true' ? (settings.banner_text || '') : '',
        requireLogin: settings.require_login === 'true',
        addedSongs: (songs || []).map(function (r) {
          return { videoId: r.video_id, title: r.title, singer: r.singer, album: r.album || '', kind: r.kind || 'song' };
        }),
        curated: (cur || []).map(function (r) {
          return {
            id: r.id, name: r.title, description: r.description || '',
            songs: (r.items || []).map(function (it) { return (it && it.videoId) || it; }).filter(Boolean)
          };
        })
      };
    });
  };

  /* ---------- admin ---------- */

  // jm-v235: plain diagnostic of the last accounts load, shown on
  // screen when it fails (status/code/message only — never tokens),
  // so a screenshot says exactly which step failed and why. Two
  // harness-verified fixes (jm-v233/v234) still failed on the real
  // phone; no more guessing.
  Api.prototype._adminDiag = '';
  Api.prototype.adminUsers = function () {
    var self = this;
    self._adminDiag = 'jm-v235';
    return self._req('GET', '/rest/v1/profiles?select=id,username,role,disabled,max_devices,locks&order=username')
      .then(function (rows) {
        if (rows && !rows.error && Array.isArray(rows)) {
          return rows.map(function (r) {
            var locks = r.locks || {};
            return {
              id: r.id, username: r.username, isAdmin: r.role === 'admin',
              disabled: !!r.disabled, maxDevices: r.max_devices || 0,
              locks: { videos: !!locks.videos, womenVoices: !!locks.women, downloads: !!locks.downloads }
            };
          });
        }
        // jm-v233: the profiles REST read is currently broken
        // server-side (verified 2026-12-18: PostgREST 500, code
        // 42P17 "infinite recursion detected in policy for relation
        // profiles") — the old code surfaced that as "your sign-in
        // expired", which was wrong and sent him to sign out/in for
        // nothing. Fall back to the admin Edge Function's list_users
        // (service-role server-side, bypasses RLS; the function
        // itself verifies the caller is an admin). It returns auth
        // users only, so role/locks/max-devices are unknown for
        // others — mark the list partial so the UI does not present
        // defaults as facts. A failed fetch still returns null, so
        // the caller can tell "could not load" from "no users".
        self._adminDiag += ' | profiles: ' + ((rows && rows._status) || '?') +
          ' ' + ((rows && rows._code) || '') + ' ' + String((rows && rows.error) || 'no rows').slice(0, 120);
        // jm-v235: profiles fails with 500 (RLS recursion), not 401,
        // so _req never refreshes — an expired access token then went
        // straight to the function and died there. Refresh first when
        // the token is expired or near it, then fall back.
        var expMs = 0;
        try {
          var tk = self._token || ((self.store && self.store.get('user')) || {}).token || '';
          var pp = String(tk).split('.');
          if (pp.length === 3) expMs = (JSON.parse(atob(pp[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0) * 1000;
        } catch (e) {}
        self._adminDiag += ' | token: ' + (!expMs ? 'unknown' : (expMs > Date.now() ? Math.round((expMs - Date.now()) / 60000) + 'm left' : 'expired ' + Math.round((Date.now() - expMs) / 60000) + 'm ago'));
        if (expMs && expMs > Date.now() + 120000) return self._adminUsersViaFunction();
        return self._refreshAccess().then(function (ok) {
          self._adminDiag += ' | refresh: ' + (ok ? 'ok' : ('failed ' + (self._refreshFail || '')));
          return self._adminUsersViaFunction();
        });
      });
  };
  Api.prototype._adminUsersViaFunction = function () {
    var self = this;
    var me = ((self.store && self.store.get('user')) || {}).username || '';
    var all = [];
    var page = 1;
    var step = function () {
      return self._fn('list_users', { page: page }).then(function (r) {
        if (!r || r.error || !Array.isArray(r.users)) {
          self._adminDiag += ' | list_users: ' + ((r && r._status) || '?') +
            ' ' + ((r && r._code) || '') + ' ' + String((r && r.error) || ('bad reply: ' + JSON.stringify(r).slice(0, 80))).slice(0, 120) +
            ((r && r._refreshFail) ? ' (refresh ' + r._refreshFail + ')' : '');
          return null;
        }
        r.users.forEach(function (u) {
          var username = String(u.email || '').split('@')[0];
          if (!username) return;
          all.push({
            id: u.id, username: username, isAdmin: username === me,
            disabled: false, maxDevices: 0,
            locks: { videos: false, womenVoices: false, downloads: false },
            partial: true
          });
        });
        if (r.users.length >= 100 && page < 20) { page++; return step(); }
        all.sort(function (a, b) { return a.username < b.username ? -1 : 1; });
        all.partial = true;
        return all;
      });
    };
    return step();
  };

  // v1.24: create with locks + max devices set at create time. The admin
  // Edge Function may or may not accept the extra fields yet (another
  // agent is deploying it), so: try with them first; if that fails, create
  // the plain account and then set the locks / max devices with the plain
  // REST calls, which always work. Never fails silently — the caller gets
  // the error to toast.
  Api.prototype.adminCreateUser = function (u, p, opts) {
    var self = this;
    // v1.36 (#34): normalize like signup/signin — an admin typing
    // "Shloime" created Shloime@jm-users.local, a DIFFERENT account
    // from shloime, which the user could then never sign into.
    u = (u || '').trim().toLowerCase(); p = (p || '').trim();
    opts = opts || {};
    var locks = opts.locks || {};
    var dbLocks = { videos: !!locks.videos, women: !!locks.womenVoices, downloads: !!locks.downloads };
    var maxDev = Math.max(0, parseInt(opts.maxDevices, 10) || 0);
    var withOpts = { username: u, password: p, role: 'user', locks: dbLocks, max_devices: maxDev };
    function ok(r) {
      if (!r || r.error) return { error: (r && (r.message || r.error)) || 'Could not create the account' };
      return { ok: true };
    }
    return self._fn('create_user', withOpts).then(function (r) {
      if (!r || !r.error) return { ok: true };
      // The function did not take the extra fields — create plain, then
      // configure with REST (same calls the Users tab already uses).
      return self._fn('create_user', { username: u, password: p, role: 'user' }).then(function (r2) {
        if (!r2 || r2.error) return ok(r2);
        var jobs = [];
        if (dbLocks.videos || dbLocks.women || dbLocks.downloads) jobs.push(self.adminLocks(u, locks));
        if (maxDev) jobs.push(self.adminMaxDevices(u, maxDev));
        if (!jobs.length) return { ok: true };
        return Promise.all(jobs).then(function (res) {
          for (var i = 0; i < res.length; i++) if (res[i] && res[i].error) return { error: res[i].error };
          return { ok: true };
        });
      });
    });
  };

  // v1.24: disable / enable an account (profiles.disabled — the sign-in
  // already refuses disabled accounts). Plain REST PATCH, no Edge Function.
  Api.prototype.adminDisableUser = function (u, disabled) {
    var self = this;
    return self._req('PATCH', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u),
      { disabled: !!disabled }).then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log(disabled ? 'account_disable' : 'account_enable', u, (disabled ? 'Disabled' : 'Enabled') + ' account ' + u + '.');
        return { ok: true };
      });
  };

  // v1.24: delete an account. Deleting the auth user needs the service
  // role, so this goes through the admin Edge Function ('delete_user').
  // If the function is not deployed yet the call fails and the caller
  // toasts the error — never a silent failure, never a dead button.
  Api.prototype.adminDeleteUser = function (u) {
    var self = this;
    return self._userIdByName(u).then(function (id) {
      if (!id) return { error: 'User not found' };
      return self._fn('delete_user', { user_id: id }).then(function (r) {
        if (!r || r.error) return { error: (r && (r.message || r.error)) || 'Could not delete the account (the admin service may not be deployed yet)' };
        self._log('account_delete', u, 'Deleted account ' + u + '.');
        return { ok: true };
      });
    });
  };

  // app.js passes a username; the Edge Function needs the user_id.
  Api.prototype._userIdByName = function (u) {
    return this._req('GET', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u) + '&select=id')
      .then(function (rows) { return (rows && rows[0] && rows[0].id) || null; });
  };

  Api.prototype.adminResetPassword = function (u, p) {
    var self = this;
    // v1.36 (#34): trim the password (a trailing space from the phone
    // keyboard is invisible but makes the new password wrong).
    p = (p || '').trim();
    return self._userIdByName(u).then(function (id) {
      if (!id) return { error: 'User not found' };
      return self._fn('reset_password', { user_id: id, password: p }).then(function (r) {
        if (!r || r.error) return { error: (r && (r.message || r.error)) || 'Could not reset the password' };
        return { ok: true };
      });
    });
  };

  Api.prototype.adminForceSignout = function (u) {
    var self = this;
    return self._userIdByName(u).then(function (id) {
      if (!id) return { error: 'User not found' };
      return self._fn('force_signout', { user_id: id }).then(function (r) {
        if (!r || r.error) return { error: (r && (r.message || r.error)) || 'Could not sign the user out' };
        return { ok: true };
      });
    });
  };

  // locks uses the app shape {videos, womenVoices, downloads}; DB key is "women".
  Api.prototype.adminLocks = function (u, locks) {
    var self = this;
    var dbLocks = { videos: !!locks.videos, women: !!locks.womenVoices, downloads: !!locks.downloads };
    return self._req('PATCH', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u), { locks: dbLocks })
      .then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log('lock_change', u, 'Locks: videos ' + (dbLocks.videos ? 'blocked' : 'allowed') +
          ', women’s voices ' + (dbLocks.women ? 'blocked' : 'allowed') +
          ', downloads ' + (dbLocks.downloads ? 'blocked' : 'allowed') + '.');
        return { ok: true };
      });
  };

  Api.prototype.adminMaxDevices = function (u, n) {
    var self = this;
    return self._req('PATCH', '/rest/v1/profiles?username=eq.' + encodeURIComponent(u),
      { max_devices: Math.max(0, parseInt(n, 10) || 0) }).then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log('max_devices_change', u, 'Max devices set to ' + n + '.');
        return { ok: true };
      });
  };

  Api.prototype.adminSettings = function () {
    return this._req('GET', '/rest/v1/app_settings?select=key,value').then(function (rows) {
      var o = {};
      if (rows && !rows.error) rows.forEach(function (r) { o[r.key] = r.value; });
      return o;
    });
  };

  Api.prototype.adminSaveSettings = function (o) {
    var self = this;
    var rows = Object.keys(o).map(function (k) { return { key: k, value: String(o[k]) }; });
    var saves = rows.map(function (row) {
      return self._req('POST', '/rest/v1/app_settings?on_conflict=key', row, 'resolution=merge-duplicates');
    });
    return Promise.all(saves).then(function (res) {
      for (var i = 0; i < res.length; i++) if (res[i] && res[i].error) return { error: res[i].error };
      if (o.require_login !== undefined) self._log('require_login_change', '', 'Require login ' + (o.require_login === 'true' ? 'ON' : 'OFF') + '.');
      return { ok: true };
    });
  };

  /* ---------- Notifications (jm-v182) ----------
     The header bell opens a receive-only inbox. Rows live in the
     public.notifications table (anyone can read; only a signed-in
     user — in practice the admin, from the Banner tab — can post).
     A failed fetch returns [] so the bell never breaks the app. */
  Api.prototype.getNotifications = function () {
    return this._req('GET', '/rest/v1/notifications?select=id,title,body,created_at&order=created_at.desc&limit=20').then(function (rows) {
      if (!rows || rows.error || !Array.isArray(rows)) return [];
      return rows;
    });
  };

  Api.prototype.postNotification = function (title, body) {
    return this._req('POST', '/rest/v1/notifications', { title: title, body: body }).then(function (r) {
      if (r && r.error) return { error: r.error };
      return { ok: true };
    });
  };

  // v1.21: fetch a video's title + channel from YouTube, server-side.
  // The Edge Function 'youtube' calls YouTube (a browser fetch is
  // blocked with a 403 on the Origin header). Used by Admin Add Song:
  // paste a link and the title + singer fill themselves in.
  Api.prototype.videoInfo = function (videoId) {
    var cfg = window.JM_CONFIG || {};
    var url = (cfg.BACKEND_URL || '') + '/functions/v1/youtube';
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (cfg.SUPABASE_ANON_KEY || ''),
        'apikey': cfg.SUPABASE_ANON_KEY || ''
      },
      body: JSON.stringify({ action: 'video', videoId: videoId })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d || d.error || !d.video) return { error: (d && d.error) || 'video lookup failed' };
      return { ok: true, video: d.video };
    }).catch(function (e) {
      return { error: String(e && e.message || e) };
    });
  };

  Api.prototype.adminAddSong = function (o) {
    var self = this;
    var m = (o.youtubeUrl || '').match(/[?&]v=([\w-]{6,})|youtu\.be\/([\w-]{6,})/);
    var vid = m ? (m[1] || m[2]) : '';
    if (!vid) return Promise.resolve({ error: 'Could not read a video ID from that link' });
    // v1.24: the overlay_songs table has NO columns for voice / acapella /
    // sefira / year (title, singer, album, kind only — see the migration),
    // so only the known columns are posted (an unknown column would 400
    // the whole insert). The flags are kept on the returned object and the
    // caller stores them locally per videoId (store.songFlags) and logs
    // them, until a migration adds the columns server-side.
    return self._req('POST', '/rest/v1/overlay_songs', {
      video_id: vid, title: o.title || 'Untitled', singer: o.artist || '',
      album: o.album || '', kind: 'song'
    }).then(function (r) {
      if (r && r.error) return { error: r.error };
      var flags = [];
      if (o.voice) flags.push('voice: ' + o.voice);
      if (o.acapella) flags.push('acapella');
      if (o.sefira) flags.push('sefira');
      if (o.year) flags.push('year ' + o.year);
      self._log('song_add', o.title || vid, 'Added "' + (o.title || vid) + '" by ' + (o.artist || '') + (flags.length ? ' (' + flags.join(', ') + ').' : '.'));
      return { ok: true, videoId: vid, flags: { voice: o.voice || '', acapella: !!o.acapella, sefira: !!o.sefira, year: o.year || 0 } };
    });
  };

  Api.prototype.adminHideSong = function (id, hidden) {
    var self = this;
    var req = hidden
      ? self._req('POST', '/rest/v1/hidden_songs', { video_id: id })
      : self._req('DELETE', '/rest/v1/hidden_songs?video_id=eq.' + encodeURIComponent(id));
    return req.then(function (r) {
      if (r && r.error) return { error: r.error };
      self._log(hidden ? 'song_hide' : 'song_unhide', id, (hidden ? 'Hid' : 'Unhid') + ' song ' + id + '.');
      return { ok: true };
    });
  };

  // input is a singer NAME (backend keys by lower-cased name).
  Api.prototype.adminHideArtist = function (name, hidden) {
    var self = this;
    var norm = String(name || '').trim().toLowerCase();
    if (!norm) return Promise.resolve({ error: 'Enter a singer name' });
    var req = hidden
      ? self._req('POST', '/rest/v1/hidden_singers', { name_norm: norm, name: String(name).trim() })
      : self._req('DELETE', '/rest/v1/hidden_singers?name_norm=eq.' + encodeURIComponent(norm));
    return req.then(function (r) {
      if (r && r.error) return { error: r.error };
      self._log(hidden ? 'singer_hide' : 'singer_unhide', name, (hidden ? 'Hid' : 'Unhid') + ' singer ' + name + '.');
      return { ok: true };
    });
  };

  Api.prototype.adminSaveLyrics = function (videoId, lyrics) {
    var self = this;
    return self._req('POST', '/rest/v1/lyrics_edits?on_conflict=video_id',
      { video_id: videoId, lyrics: lyrics }, 'resolution=merge-duplicates').then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log('lyrics_edit', videoId, 'Saved lyrics for ' + videoId + '.');
        return { ok: true };
      });
  };

  // v1.24: remove a lyrics override (the admin leaves the lyrics field
  // blank). Deletes the lyrics_edits row so the song falls back to the
  // bundled / lrclib lyrics again.
  Api.prototype.adminDeleteLyrics = function (videoId) {
    var self = this;
    return self._req('DELETE', '/rest/v1/lyrics_edits?video_id=eq.' + encodeURIComponent(videoId)).then(function (r) {
      if (r && r.error) return { error: r.error };
      self._log('lyrics_delete', videoId, 'Removed the lyrics override for ' + videoId + '.');
      return { ok: true };
    });
  };

  Api.prototype.adminCurated = function () {
    var self = this;
    return self._req('GET', '/rest/v1/curated_playlists?select=id,title,description,items,sort_order&active=eq.true&order=sort_order')
      .then(function (rows) {
        if (!rows || rows.error) return [];
        return rows.map(function (r) {
          return {
            id: r.id, name: r.title, description: r.description || '',
            songs: (r.items || []).map(function (it) { return (it && it.videoId) || it; }).filter(Boolean)
          };
        });
      });
  };

  Api.prototype.adminSaveCurated = function (o) {
    var self = this;
    var items = (o.songs || []).map(function (id) { return { videoId: id }; });
    return self._req('POST', '/rest/v1/curated_playlists',
      { title: o.name || 'New playlist', description: o.description || '', items: items, sort_order: 0, active: true })
      .then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log('curated_create', o.name || '', 'Created curated playlist "' + (o.name || '') + '" (' + items.length + ' songs).');
        return { ok: true };
      });
  };

  // v1.24: delete a curated playlist (soft-delete: active=false, so the
  // row stays in the log instead of vanishing).
  Api.prototype.adminDeleteCurated = function (id) {
    var self = this;
    return self._req('PATCH', '/rest/v1/curated_playlists?id=eq.' + encodeURIComponent(id),
      { active: false }).then(function (r) {
        if (r && r.error) return { error: r.error };
        self._log('curated_delete', id, 'Deleted curated playlist ' + id + '.');
        return { ok: true };
      });
  };

  Api.prototype.adminBanner = function (text) {
    var self = this;
    var t = String(text || '').trim();
    var saves = [
      self._req('POST', '/rest/v1/app_settings?on_conflict=key',
        { key: 'banner_text', value: t }, 'resolution=merge-duplicates'),
      self._req('POST', '/rest/v1/app_settings?on_conflict=key',
        { key: 'banner_active', value: t ? 'true' : 'false' }, 'resolution=merge-duplicates')
    ];
    return Promise.all(saves).then(function (res) {
      for (var i = 0; i < res.length; i++) if (res[i] && res[i].error) return { error: res[i].error };
      self._log(t ? 'banner_update' : 'banner_clear', '', t ? 'Banner set: "' + t + '"' : 'Banner cleared.');
      return { ok: true };
    });
  };

  Api.prototype.adminActivity = function (filter, q) {
    var self = this;
    var path = '/rest/v1/activity_log?select=actor,action,target,detail,created_at&order=created_at.desc&limit=200';
    if (filter) path += '&action=eq.' + encodeURIComponent(filter);
    if (q) {
      var s = '*' + q.replace(/[*%,]/g, '') + '*';
      path += '&or=(actor.ilike.' + encodeURIComponent(s) + ',target.ilike.' + encodeURIComponent(s) + ',detail.ilike.' + encodeURIComponent(s) + ')';
    }
    return self._req('GET', path).then(function (rows) {
      if (!rows || rows.error) return [];
      return rows.map(function (r) {
        return { action: r.action, username: r.actor, detail: r.detail, at: r.created_at, target: r.target };
      });
    });
  };

  window.JMAPI = Api;
})();
