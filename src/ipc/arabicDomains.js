// ── Domain resolution for the title-resolved source tier ─────────────────────
// These sites rotate their host (a 301 to a new `webNNNNNx` host from one load
// to the next, a new TLD when a domain is seized), and they do it while the app
// is running. A static domain list therefore fails with a 403 and a silent
// failover.
//
// The mechanism:
//   1. every provider keeps a short list of *stable seeds* — hosts that only
//      redirect — never the versioned host as the fixed base;
//   2. a seed is fetched with redirects followed and the origin of the final
//      response becomes the base for the rest of the run;
//   3. the last-known-good origin is persisted with a short TTL and
//      health-checked before it is trusted; when it fails the seeds are
//      re-probed;
//   4. a host is only poisoned on a host-level failure (DNS, TLS, connection,
//      5xx). A 403 from a bare POST, a 404 on one post or a 429 rate limit says
//      nothing about the host.
//
// Pure apart from the injected `request`; unit-tested in
// test/arabic-domains.test.mjs.

"use strict";

const { BUILT_IN } = require("./arabicProviders.js");

/**
 * The seeds that ship with the app. The live list comes from the provider
 * registry (built-in file, refreshed from the repo); these are the defaults the
 * resolver falls back to and what the unit tests assert against.
 */
const SEEDS = Object.fromEntries(
  Object.values(BUILT_IN.providers).map((provider) => [provider.id, [...provider.seeds]]),
);

/**
 * Providers whose host carries a version (`n.alooytv19.xyz`) announce the
 * current one on a landing page. When no seed answers, that page is the only
 * place that knows the new host.
 */
const LANDINGS = Object.fromEntries(
  Object.values(BUILT_IN.providers).map(p => [p.id, p.landings]),
);

/** How long a probed origin is trusted without another health check. */
const LIVE_TTL = 30 * 60 * 1000;
/** How long a host that failed at the host level is skipped. */
const DEAD_TTL = 10 * 60 * 1000;

const HOST_FAILURE =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|EPROTO|CERT_|ERR_TLS|self[- ]signed|unable to verify|does not match certificate|socket hang up|timeout|timed out|too many redirects|getaddrinfo/i;

/**
 * True for failures that mean "this host is unusable", never for a page-level
 * answer (403 challenge, 404 post, 429 rate limit).
 */
function isHostFailure(error) {
  if (!error) return false;
  if (typeof error.status === "number") return error.status >= 500;
  return HOST_FAILURE.test(`${error.code || ""} ${error.message || ""}`);
}

/**
 * @param {object} [options]
 * @param {(url: string, options?: object) => Promise<{status:number,url:string}>} options.request
 * @param {() => number} [options.now]
 * @param {{get:(key:string)=>string|null, set:(key:string,value:string|null)=>void}} [options.store]
 * @param {Record<string,string[]>} [options.seeds]
 * @param {(…args:any[])=>void} [options.log]
 */
function createDomainResolver({
  request,
  now = () => Date.now(),
  store = null,
  seeds = SEEDS,
  landings = LANDINGS,
  log = () => {},
} = {}) {
  const live = new Map(); // sourceId -> { origin, at }
  const dead = new Map(); // `${sourceId}|${origin}` -> until

  const seedsFor = (sourceId) => [...(seeds[sourceId] || [])];

  const isDead = (sourceId, origin) => {
    const until = dead.get(`${sourceId}|${origin}`);
    return until != null && now() < until;
  };

  function markDead(sourceId, origin, reason) {
    if (!origin) return;
    dead.set(`${sourceId}|${origin}`, now() + DEAD_TTL);
    if (live.get(sourceId)?.origin === origin) live.delete(sourceId);
    try {
      store?.set(sourceId, null);
    } catch {
      // persistence is best-effort
    }
    log(`${sourceId}: ${origin} marked dead (${reason})`);
  }

  function remember(sourceId, origin) {
    if (!origin) return;
    dead.delete(`${sourceId}|${origin}`);
    live.set(sourceId, { origin, at: now() });
    try {
      store?.set(sourceId, origin);
    } catch {
      // persistence is best-effort
    }
  }

  function stored(sourceId) {
    const inMemory = live.get(sourceId);
    if (inMemory) return inMemory;
    let persisted = null;
    try {
      persisted = store?.get(sourceId) || null;
    } catch {
      persisted = null;
    }
    if (!persisted) return null;
    // A persisted origin has never been health-checked in this process.
    const entry = { origin: persisted, at: 0 };
    live.set(sourceId, entry);
    return entry;
  }

  async function probe(origin, jar) {
    return request(`${origin}/`, {
      jar,
      discardBody: true,
      timeoutMs: 15000,
      maxRedirects: 6,
    });
  }

  /** Asks a provider's landing pages which host it currently serves from. */
  async function discover(sourceId, jar, skip) {
    const raw = landings[sourceId];
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(
      (entry) => entry?.url && (entry?.domain || entry?.pattern),
    );
    for (const landing of list) {
      const found = await discoverFrom(sourceId, landing, jar, skip);
      if (found) return found;
    }
    return null;
  }

  async function discoverFrom(sourceId, landing, jar, skip) {
    let body = "";
    try {
      const res = await request(landing.url, { jar, timeoutMs: 15000, maxRedirects: 6 });
      if (res.status < 200 || res.status >= 400) return null;
      body =
        typeof res.body === "string" ? res.body : Buffer.from(res.body || "").toString("utf8");
    } catch (error) {
      log(`${sourceId}: landing page failed → ${error?.message || error}`);
      return null;
    }
    const found = [];
    for (const match of body.match(landing.pattern || /https:\/\/[a-z0-9.-]+(?=[/\s"'])/gi) || []) {
      let origin;
      try {
        origin = new URL(match).origin;
        const host = new URL(origin).hostname;
        if (landing.domain && host !== landing.domain && !host.endsWith(`.${landing.domain}`)) continue;
      } catch {
        continue;
      }
      if (origin !== skip && !found.includes(origin)) found.push(origin);
    }
    found.sort((a, b) => Number(landing.prefer?.test(b)) - Number(landing.prefer?.test(a)));
    for (const origin of found) {
      if (isDead(sourceId, origin)) continue;
      try {
        const res = await probe(origin, jar);
        if (res.status >= 200 && res.status < 400) {
          let final = origin;
          try {
            final = new URL(res.url).origin;
          } catch {
            // keep the discovered host
          }
          remember(sourceId, final);
          log(`${sourceId}: discovered ${final}`);
          return final;
        }
      } catch (error) {
        if (isHostFailure(error)) markDead(sourceId, origin, error?.message || error);
      }
    }
    return null;
  }

  /**
   * The origin to use for `sourceId`, or null when no seed answers.
   * @param {string} sourceId
   * @param {{jar?: object, skip?: string|null}} [options]
   */
  async function resolveBase(sourceId, { jar = null, skip = null } = {}) {
    const known = stored(sourceId);
    if (known && known.origin !== skip && now() - known.at < LIVE_TTL && !isDead(sourceId, known.origin)) {
      return known.origin;
    }

    const candidates = [];
    if (known?.origin) candidates.push(known.origin);
    for (const seed of seedsFor(sourceId)) {
      if (!candidates.includes(seed)) candidates.push(seed);
    }

    for (const candidate of candidates) {
      if (!candidate || candidate === skip) continue;
      if (isDead(sourceId, candidate)) continue;
      try {
        const res = await probe(candidate, jar);
        if (res.status >= 200 && res.status < 400) {
          let origin = candidate;
          try {
            origin = new URL(res.url).origin;
          } catch {
            // keep the seed itself
          }
          if (origin === skip) continue;
          remember(sourceId, origin);
          return origin;
        }
        if (res.status >= 500) {
          markDead(sourceId, candidate, `HTTP ${res.status}`);
          continue;
        }
        // The host answered; it is just not serving this request right now.
        log(`${sourceId}: ${candidate} answered HTTP ${res.status}`);
      } catch (error) {
        if (isHostFailure(error)) {
          markDead(sourceId, candidate, error?.message || error);
        } else {
          log(`${sourceId}: ${candidate} probe failed → ${error?.message || error}`);
        }
      }
    }
    return discover(sourceId, jar, skip);
  }

  return {
    seedsFor,
    resolveBase,
    remember,
    markDead,
    isDead,
    isHostFailure,
    knownOrigin: (sourceId) => stored(sourceId)?.origin ?? null,
  };
}

module.exports = {
  SEEDS,
  LANDINGS,
  LIVE_TTL,
  DEAD_TTL,
  isHostFailure,
  createDomainResolver,
};
