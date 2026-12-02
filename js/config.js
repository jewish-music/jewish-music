/* Jewish Music — backend config (ONE place).
   BACKEND IS SUPABASE — ZERO CLOUDFLARE in this project (hard rule).
   No Cloudflare Workers, Pages, D1, or cloudflare.com anywhere.
   LIVE since v1.9 (2026-11-26): the user created the NEW "Jewish Music"
   Supabase project (separate from Bobov Friends), ran the migration +
   grant fix, turned Confirm email OFF. BACKEND_URL is that project's URL
   and SUPABASE_ANON_KEY is its publishable key. Sign-in, sync and admin
   work against it. If both are ever emptied (""), the app runs fully
   offline and those screens show "backend not connected yet". */
window.JM_CONFIG = {
  BACKEND_URL: "https://ayrzhnrdqlngbcdcyquy.supabase.co",               // <-- Supabase project URL, e.g. "https://abcdefgh.supabase.co"
  SUPABASE_ANON_KEY: "sb_publishable_I66vAtp9YdKtk0GFGTOwvg_2ekQxYes",        // <-- Supabase anon (publishable) key for the same project
  APP_NAME: "Jewish Music",
  // VERSION is the single version constant for the WEB app (the APK uses
  // the bridge's getVersion instead). It is what Settings shows and what
  // the update check falls back to — keep it equal to version.json's
  // versionName at release time, or Settings goes stale again.
  VERSION: "1.34",
  LRC_API: "https://lrclib.net/api/get"
};
