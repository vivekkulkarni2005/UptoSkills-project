"use strict";

/**
 * Public base URL of the backend: the address mail clients must be able to reach for
 * open pixels and click links. localhost never works for a real inbox.
 *
 * Priority (first match wins):
 *   1. API_URL (public)        fixed domain (production, ngrok static domain, named Cloudflare tunnel)
 *   2. TUNNEL_METRICS_URL      cloudflared quick tunnel started by docker compose (profile "tunnel")
 *   3. NGROK_API_URL           ngrok agent API, e.g. http://ngrok:4040
 *   4. API_URL (local)         e.g. docker-compose default http://localhost:8080. Dev only, logs a warning.
 *
 * generateTracking() is synchronous, so the value is cached and refreshed in the background.
 * Callers just use getApiUrlSync() and never have to become async.
 */

const REFRESH_MS = Number(process.env.PUBLIC_URL_REFRESH_MS) || 30000;
const FETCH_TIMEOUT_MS = 2500;

let cache = { url: null, source: null };
let timer = null;
let inflight = null;
let warnedLocal = false;
let lastLogged = null;

function clean(u) {
  return String(u || "").trim().replace(/\/+$/, "");
}

function isLocalUrl(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return (
      h === "localhost" ||
      h === "0.0.0.0" ||
      h === "::1" ||
      h === "[::1]" ||
      h.endsWith(".local") ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  } catch (_) {
    return true;
  }
}

async function getJson(url, fetchImpl) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res || !res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** One discovery pass. Never throws. */
async function resolveOnce(env = process.env, fetchImpl = globalThis.fetch) {
  // docker-compose defaults API_URL to http://localhost:8080 when .env has none. A local value can never
  // work for a real inbox, so it must not hide a tunnel that is running.
  const fixed = clean(env.API_URL);
  if (fixed && !isLocalUrl(fixed)) return { url: fixed, source: "env" };

  if (clean(env.TUNNEL_METRICS_URL) && fetchImpl) {
    try {
      const j = await getJson(`${clean(env.TUNNEL_METRICS_URL)}/quicktunnel`, fetchImpl);
      if (j && j.hostname) return { url: `https://${j.hostname}`, source: "cloudflared" };
    } catch (_) {
      /* tunnel not ready yet, next refresh will retry */
    }
  }

  if (clean(env.NGROK_API_URL) && fetchImpl) {
    try {
      const j = await getJson(`${clean(env.NGROK_API_URL)}/api/tunnels`, fetchImpl);
      const t = j && Array.isArray(j.tunnels) ? j.tunnels.find((x) => String(x.public_url || "").startsWith("https://")) : null;
      if (t) return { url: clean(t.public_url), source: "ngrok" };
    } catch (_) {
      /* ngrok not ready yet */
    }
  }

  if (fixed) return { url: fixed, source: "env-local" };
  return { url: null, source: null };
}

async function refresh() {
  if (inflight) return inflight;
  inflight = resolveOnce()
    .then((found) => {
      if (found.url && found.source !== "env-local") {
        cache = found;
        if (lastLogged !== found.url) {
          lastLogged = found.url;
          console.log(JSON.stringify({ level: "info", msg: "tracking.public_url", url: found.url, source: found.source }));
        }
      }
      return cache;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function ensureRefreshing() {
  if (timer) return;
  const env = process.env;
  if (!clean(env.TUNNEL_METRICS_URL) && !clean(env.NGROK_API_URL)) return; // nothing to discover
  refresh();
  timer = setInterval(refresh, REFRESH_MS);
  if (timer.unref) timer.unref(); // never keep the process alive just for this
}

/** Sync getter used by generateTracking(). Returns null when no public URL is known. */
function getApiUrlSync() {
  const fixed = clean(process.env.API_URL);
  if (fixed && !isLocalUrl(fixed)) return fixed;
  ensureRefreshing();
  return cache.url || fixed || null;
}

/** Same as getApiUrlSync but falls back to local dev URL and warns once, so behaviour is unchanged for dev. */
function getApiUrlOrLocal() {
  const url = getApiUrlSync() || "http://localhost:3000";
  if (isLocalUrl(url) && !warnedLocal) {
    warnedLocal = true;
    console.warn(
      JSON.stringify({
        level: "warn",
        msg: "tracking.public_url_missing",
        detail: `Using ${url}. Opens and clicks from real inboxes will NOT be recorded. Set a public API_URL or start the tunnel profile (COMPOSE_PROFILES=tunnel).`,
      })
    );
  }
  return url;
}

function describe() {
  const url = getApiUrlSync();
  const fixed = clean(process.env.API_URL);
  let source = null;
  if (url && fixed && url === fixed) source = isLocalUrl(fixed) ? "env-local" : "env";
  else if (url && url === cache.url) source = cache.source;
  return { url, source, reachableFromInternet: !!url && !isLocalUrl(url) };
}

function _resetForTests() {
  cache = { url: null, source: null };
  if (timer) clearInterval(timer);
  timer = null;
  inflight = null;
  warnedLocal = false;
  lastLogged = null;
}

ensureRefreshing();

module.exports = { getApiUrlSync, getApiUrlOrLocal, describe, refresh, resolveOnce, isLocalUrl, _resetForTests };
