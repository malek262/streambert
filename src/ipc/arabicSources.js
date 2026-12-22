// ── Title-resolved (Arabic / general) source resolvers ───────────────────────
// Every provider here is searched by *title* (no TMDB/IMDb id exists on these
// sites), the best match is scored, seasons/episodes are mapped from the
// provider's own labels, and a direct stream is extracted in the main process.
// Verified endpoint shapes: docs/ARABIC_SOURCES_REPORT.md, and the independent
// audit in docs/SOURCES_AUDIT_REPORT.md (endpoint/domain layer, 2026-12-10).
//
// No YouTube anywhere. Ambiguous matches are never guessed: the resolver
// returns `needsPicker` with candidates and the renderer asks the user.
//
// The whole layer is built by `createLayer()` so every piece that talks to the
// network can be exercised with fixtures (test/arabic-sources.test.mjs).

"use strict";

const defaultHttp = require("./arabicHttp");
const { SEEDS, createDomainResolver, isHostFailure } = require("./arabicDomains");
const { createCache } = require("./arabicCache");
const { createMemo } = require("./arabicMemo");
const { createProviderRegistry } = require("./arabicProviders.js");

// Pure helpers are CommonJS and live next to this file: everything the main
// process loads at runtime must stay inside the packaged roots (src/ipc/**),
// and an asar cannot resolve ESM imports from src/utils.
const _mods = {
  ...require("./arabicTitle.js"),
  ...require("./arabicMatch.js"),
  ...require("./arabicParsers.js"),
  ...require("./arabicHtml.js"),
};

const DEBUG = !!process.env.ARABIC_DEBUG;
const redact = message => String(message).replace(/https?:\/\/[^\s]+/gi, link => {
  try { return new URL(link).origin; } catch { return "[url]"; }
});
const log = (...args) => {
  if (DEBUG) console.error("[arabic]", ...args.map(redact));
};

/** How many pages a paginating provider search walks. */
const CINEMANA_PAGES = 3;
const LODYNET_PAGES = 2;
/** FaselHD's live search answers 429 after ~8 rapid calls. */
const FASELHD_MIN_GAP_MS = 1100;
/** Akwam's sitemap index is a daily snapshot. */
const AKWAM_INDEX_TTL = 24 * 60 * 60 * 1000;
/** Alternates tried after a dead stream, never an unrelated title. */
const MAX_RETRIES = 3;

// Navigation links that show up in provider search fragments
const JUNK_TITLES =
  /^(عرض|عرض جميع|عرض الكل|show all|all results|more|next|previous|التالي|السابق|تحميل|مشاهدة|watch|download)$/i;

const httpError = (url, status) => {
  const error = new Error(`HTTP ${status} from ${redact(url)}`);
  error.status = status;
  error.url = url;
  return error;
};

const idFromCinemanaUrl = (url) => String(url ?? "").match(/watch=(\d+)/)?.[1] ?? null;

/** "1080p" / "720p" from a stream URL, else a positional label. */
function qualityLabel(url, index) {
  const text = String(url ?? "");
  const height = text.match(/(\d{3,4})p/i);
  if (height) return `${height[1]}p`;
  const dimensions = text.match(/(\d{3,4})x(\d{3,4})/i);
  if (dimensions) return `${dimensions[2]}p`;
  return `Quality ${index + 1}`;
}

/** Cinemana's own stream proxy: the CDN behind the raw URL is IP-bound (403). */
const cinemanaProxy = (base, url) =>
  `${base}/cinema-stream?url=${encodeURIComponent(url)}`;

function createLayer(options = {}) {
  const http = options.http || defaultHttp;
  const mods = options.mods || _mods;
  const now = options.now || (() => Date.now());
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const cache = options.cache || createCache();
  const domainStore = options.domainStore || {
    get: (key) => cache.get(`origin:${key}`)?.value ?? null,
    set: (key, value) => cache.set(`origin:${key}`, value),
  };
  // The provider directory: built-in file, refreshed from the repo at most once
  // a day. The resolver reads it through live views, so a refresh takes effect
  // on the next resolve without rebuilding anything.
  const providers =
    options.providers || createProviderRegistry({ request: http.request, now, log });
  let activeDirectory;
  let activeDomains;
  function domainsForRevision() {
    if (options.domains) return options.domains;
    const revision = providers.version();
    if (activeDirectory === revision) return activeDomains;
    activeDirectory = revision;
    activeDomains = createDomainResolver({
      request: http.request,
      now,
      store: {
        get: id => domainStore.get(`${revision}:${id}`),
        set: (id, value) => domainStore.set(`${revision}:${id}`, value),
      },
      log,
      seeds: Object.fromEntries(SOURCE_IDS.map(id => [id, providers.seedsFor(id)])),
      landings: Object.fromEntries(SOURCE_IDS.map(id => [id, providers.landingsFor(id)])),
    });
    return activeDomains;
  }
  const lastSearchAt = new Map();

  // ── Session cache ──────────────────────────────────────────────────────────
  // Everything a resolve does before it opens the episode's own watch page is
  // the same for the next episode of the same series, so it is kept for the
  // session: the search answers, the series page with its season list, and the
  // episode list of a season. `options.memo === false` turns it off.
  const memoOn = options.memo !== false;
  // An episode runs for most of an hour: the answers a resolve paid for must
  // still be there when the next one is asked for.
  const SEARCH_TTL = 6 * 60 * 60 * 1000;
  const searchMemo = createMemo({ ttl: SEARCH_TTL, max: 400 });
  const pageMemo = createMemo({ ttl: SEARCH_TTL, max: 40 });
  const episodesMemo = createMemo({ ttl: SEARCH_TTL, max: 200 });
  // The candidates one title search returns. Keyed by the bare title, the type
  // and the season, so the next episode of the same series is served from here
  // and only its own watch page is fetched.
  const poolMemo = createMemo({ ttl: SEARCH_TTL, max: 200 });
  /** Run `fn` under `key`, or return the cached answer when caching is on. */
  const remember = (memo, key, fn, options2) =>
    memoOn ? memo.wrap(key, fn, options2) : fn();

  // ── Per-run context ────────────────────────────────────────────────────────

  function wrapHttp(ctx) {
    // A provider rotates its host mid-run: any answer that came back from a
    // request to our own base and ended on another origin moves the base.
    const adopt = (res, url) => {
      if (!res || typeof res.url !== "string" || !ctx.base) return res;
      let requested;
      let finalOrigin;
      try {
        requested = new URL(url).origin;
        finalOrigin = new URL(res.url).origin;
      } catch {
        return res;
      }
      if (requested !== ctx.base) return res;
      if (finalOrigin !== ctx.base && res.status >= 200 && res.status < 400) {
        ctx.base = finalOrigin;
        ctx.domains.remember(ctx.sourceId, finalOrigin);
      }
      return res;
    };

    const getText = async (url, opts) => {
      const res = adopt(await http.request(url, opts), url);
      if (res.status < 200 || res.status >= 300) throw httpError(url, res.status);
      return res.body;
    };

    return {
      request: async (url, opts) => adopt(await http.request(url, opts), url),
      getText,
      getJson: async (url, opts) =>
        JSON.parse(
          await getText(url, {
            ...opts,
            headers: { Accept: "application/json, text/plain, */*", ...(opts?.headers || {}) },
          }),
        ),
      postForm: async (url, form, opts) => adopt(await http.postForm(url, form, opts), url),
      postJson: async (url, payload, opts) => adopt(await http.postJson(url, payload, opts), url),
    };
  }

  function createContext(context = {}, sourceId = "") {
    const ctx = {
      jar: context.jar || http.createCookieJar(),
      sourceId,
      base: null,
      http: null,
      report: context.report || (() => {}),
      userPicked: context.userPicked || null,
      pickedUrl: null,
      alternates: [],
      // Set when this pass answered from the cached candidate pool.
      poolKey: null,
      usePool: true,
      cache,
      domains: domainsForRevision(),
      now,
    };
    ctx.http = wrapHttp(ctx);
    return ctx;
  }

  /**
   * Run `fn()` against the provider's current origin.
   * `null` (no stream / no match) is a valid result. Only a host-level failure
   * (DNS, TLS, connection, 5xx) marks the host dead and moves to the next seed;
   * a 404 on one post or a 403 from a bare POST says nothing about the host.
   */
  async function withBase(sourceId, ctx, fn) {
    const domains = ctx.domains;
    const origin = await domains.resolveBase(sourceId, { jar: ctx.jar });
    if (!origin) throw new Error(`${sourceId}: no reachable domain`);
    ctx.base = origin;
    try {
      return await fn();
    } catch (error) {
      if (!isHostFailure(error)) throw error;
      domains.markDead(sourceId, ctx.base, error?.message || error);
      const next = await domains.resolveBase(sourceId, { jar: ctx.jar, skip: ctx.base });
      if (!next) throw error;
      ctx.base = next;
      return await fn();
    }
  }

  async function throttle(sourceId, minGapMs) {
    const wait = (lastSearchAt.get(sourceId) || 0) + minGapMs - now();
    if (wait > 0) await sleep(wait);
    lastSearchAt.set(sourceId, now());
  }

  // ── Shared selection helpers ───────────────────────────────────────────────

  function toPickerList(ranked, { limit = 8, minScore = 0 } = {}) {
    const seen = new Set();
    const out = [];
    for (const entry of ranked || []) {
      const candidate = entry.candidate || {};
      const key = candidate.url || candidate.id || candidate.title;
      if (!key || seen.has(key)) continue;
      if (JUNK_TITLES.test(String(candidate.title ?? "").trim())) continue;
      if (typeof entry.score === "number" && entry.score < minScore) continue;
      seen.add(key);
      const parts =
        entry.parts || mods.parseTitleParts(candidate.title ?? "", candidate.url ?? null);
      out.push({
        id: candidate.id ?? null,
        title: candidate.title ?? "",
        url: candidate.url ?? null,
        image: candidate.image ?? candidate.poster ?? null,
        year: candidate.year ?? parts?.year ?? null,
        // The provider's own kind ("seasons" | "movies" | "episodes" | …) and
        // season must survive the round trip: the resolvers branch on them.
        kind: candidate.kind ?? null,
        season: candidate.season ?? parts?.season ?? null,
        type: parts?.isMovie === true ? "movie" : parts?.isMovie === false ? "tv" : null,
        score: Number((entry.score ?? 0).toFixed(3)),
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function select(candidates, queries, opts, ctx) {
    // A row without an absolute URL can never be opened (providers emit
    // placeholder rows with "url": null), and a decorative anchor whose only
    // label is its own link is not a title either.
    const pool = (candidates || []).filter(
      (candidate) =>
        /^https?:\/\//i.test(String(candidate?.url ?? "")) &&
        !mods.looksLikeUrl(String(candidate?.title ?? "")),
    );
    const result = mods.pickBestCandidate(pool, queries, {
      ...opts,
      // The title the viewer asked for decides whenever it is there; the
      // provider's own names for it only answer when it is not.
      primaryCount: ctx?.primaryQueries || 0,
    });
    let picked = result.best;
    // Only a title the *user* chose in the disambiguation picker bypasses
    // scoring. Internal retries must keep clearing the threshold, otherwise a
    // dead stream would silently fall back to an unrelated title.
    if (!picked && ctx?.userPicked) {
      picked = pool.find((candidate) => candidate.url === ctx.userPicked) || null;
    }
    log(
      `match: ${pool.length} candidates → ${picked ? `picked "${picked.title}"` : result.reason}`,
    );
    if (ctx) {
      ctx.pickedUrl = picked?.url ?? null;
      // The retry queue is built once, from the first ranking: re-running
      // select() with the single retried candidate would empty it.
      if (!ctx.alternates.length) {
        ctx.alternates = toPickerList(result.ranked, {
          limit: 6,
          minScore: mods.MATCH_THRESHOLD,
        }).filter((candidate) => candidate.url && candidate.url !== ctx.pickedUrl);
      }
    }
    return {
      picked,
      ambiguous: result.ambiguous && !ctx?.userPicked,
      ranked: result.ranked,
    };
  }

  /**
   * Next candidate worth retrying: it must clear the match threshold and, for a
   * series, must not carry a season/episode number that contradicts the request.
   */
  function pickNextAlternate(alternates, tried, args) {
    for (const candidate of alternates || []) {
      if (!candidate.url || tried.has(candidate.url)) continue;
      if (candidate.score != null && candidate.score < mods.MATCH_THRESHOLD) continue;
      if (args.type === "tv" && args.season != null && args.episode != null) {
        const parts = mods.parseTitleParts(candidate.title ?? "", candidate.url);
        if (parts.season != null && Number(parts.season) !== Number(args.season)) continue;
        if (parts.episode != null && Number(parts.episode) !== Number(args.episode)) continue;
      }
      return candidate;
    }
    return null;
  }

  /**
   * A per-episode provider page may only be played when its own season/episode
   * markers match the request (title and URL slug are both consulted).
   */
  function matchesEpisode(entry, season, episode) {
    const parts = mods.parseTitleParts(entry?.title ?? "", entry?.url ?? null);
    if (parts.episode == null || Number(parts.episode) !== Number(episode)) return false;
    if (parts.season != null && Number(parts.season) !== Number(season)) return false;
    return true;
  }

  /**
   * The season block a request asks for. A site that labels its only season
   * differently (or not at all) is still usable; a block that names another
   * season never is: playing it would silently answer a different question.
   */
  function pickSeason(seasons, season) {
    const exact = (seasons || []).find((entry) => Number(entry.number) === Number(season));
    if (exact) return exact;
    const only = (seasons || []).length === 1 ? seasons[0] : null;
    return only && only.number == null ? only : null;
  }

  /**
   * The candidates for one title, cached for the session: the next episode of a
   * series must not search the site again. A pass that answers from the pool and
   * still finds nothing drops it and searches again (see `runPass`).
   */
  async function searchCandidates(ctx, args, search, { concurrency = 3 } = {}) {
    const queries = args.queries || [];
    const bare = (args.bareQueries?.length ? args.bareQueries : queries)
      .map((query) => String(query ?? "").trim())
      .filter(Boolean);
    const key = `pool:${ctx.sourceId}:${ctx.base}:${args.type ?? ""}:${args.year ?? ""}:${
      args.type === "tv" ? (args.season ?? "") : ""
    }:${bare.join("|")}`;
    if (memoOn && ctx.usePool !== false) {
      const hit = poolMemo.get(key);
      if (hit) {
        ctx.poolKey = key;
        log(`${ctx.sourceId}: ${hit.length} candidates from the session cache`);
        return hit;
      }
    }
    const hits = await searchAll(queries, search, { concurrency, ctx });
    if (memoOn && hits.length) poolMemo.set(key, hits);
    return hits;
  }

  /**
   * Run *every* query and merge the results.
   * Stopping at the first query with hits hides the right answer: relevance
   * search on these sites is newest-first, so the bare title often returns only
   * unrelated posts while a qualified query returns the exact episode.
   */
  async function searchAll(queries, search, { concurrency = 3, ctx = null } = {}) {
    const list = [
      ...new Set((queries || []).map((query) => String(query ?? "").trim()).filter(Boolean)),
    ];
    const out = [];
    let next = 0;
    let hostError = null;

    const worker = async () => {
      while (next < list.length) {
        const query = list[next];
        next += 1;
        try {
          // One answer per provider, host and query: the next episode of the
          // same series must not search the site again.
          const key = `search:${ctx?.sourceId}:${ctx?.base}:${query}`;
          // A stale pool must also refresh the queries that populated it.
          if (ctx?.usePool === false) searchMemo.remove(key);
          const hits = (await remember(searchMemo, key, async () => {
            const results = await search(query);
            // Empty pages can be temporary. Memo deliberately skips undefined.
            return results?.length ? results : undefined;
          })) || [];
          log(`search "${query}" → ${hits.length} hits`);
          out.push(...hits);
        } catch (error) {
          log(`search "${query}" failed → ${error?.message || error}`);
          if (isHostFailure(error) && !hostError) hostError = error;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker),
    );
    // Nothing at all plus a host-level failure means the host is the problem.
    if (hostError && !out.length) throw hostError;
    return out;
  }

  // ── Vinovo (shared by Shahid4u and Lodynet) ────────────────────────────────

  async function resolveVinovo(embedUrl, ctx) {
    const code = mods.parseVinovoCode(embedUrl);
    if (!code) return null;

    let origin;
    try {
      origin = new URL(embedUrl).origin;
    } catch {
      return null;
    }

    const embedRes = await http.request(`${origin}/e/${code}`, {
      jar: ctx.jar,
      headers: { Referer: `${origin}/` },
    });
    if (embedRes.status < 200 || embedRes.status >= 300) return null;
    const embed = mods.parseVinovoEmbed(embedRes.body);
    if (!embed.token || !embed.dataBase) return null;

    // The site may redirect to another domain: the API must be called on the
    // origin the embed page actually served, with its cookies.
    const finalOrigin = new URL(embedRes.url).origin;
    const apiRes = await http.request(`${finalOrigin}/api/file/url/${code}`, {
      jar: ctx.jar,
      method: "POST",
      body: new URLSearchParams({ recaptcha: "", token: embed.token }).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Accept: "application/json, text/plain, */*",
        Origin: finalOrigin,
        Referer: `${finalOrigin}/e/${code}`,
        "X-Requested-With": "XMLHttpRequest",
      },
    });
    const token = mods.parseVinovoToken(apiRes.body);
    if (!token) return null;

    return {
      kind: "mp4",
      url: `${embed.dataBase.replace(/\/+$/, "")}/stream/${token}`,
      // The CDN rejects requests without a User-Agent.
      headers: { "User-Agent": http.USER_AGENT },
      followRedirects: true,
    };
  }

  // ── Cinemana ───────────────────────────────────────────────────────────────

  async function cinemanaFindEpisode(ctx, entry, season, episode) {
    const entryId = idFromCinemanaUrl(entry.url);
    if (!entryId) return null;

    const index = await remember(pageMemo, `cinemana:index:${ctx.base}:${entryId}`, async () => {
      const html = await ctx.http.getText(`${ctx.base}/watch=${entryId}/`, { jar: ctx.jar });
      return mods.parseCinemanaSeasons(html);
    });
    const seasonEntry = index.seasons.find((s) => s.number === season);
    if (seasonEntry) {
      const episodes = index.episodes[seasonEntry.id] || [];
      const hit = episodes.find((e) => e.number === episode);
      if (hit) return hit.id;

      const more = index.loadMore.find((m) => m.seasonId === seasonEntry.id);
      if (more) {
        let page = more.page;
        for (let i = 0; i < 6; i++) {
          const res = await ctx.http.postForm(
            `${ctx.base}/wp-admin/admin-ajax.php`,
            {
              action: "load_more_episodes",
              season_id: seasonEntry.id,
              page: String(page),
              current_post_id: more.current || entryId,
            },
            { jar: ctx.jar, headers: { Referer: `${ctx.base}/watch=${entryId}/` } },
          );
          if (res.status < 200 || res.status >= 300) break;
          const extra = mods.parseCinemanaEpisodeAnchors(res.body);
          if (!extra.length) break;
          const found = extra.find((e) => e.number === episode);
          if (found) return found.id;
          page += 1;
        }
      }
    }

    // Older posts render no index: fall back to searching the exact episode title.
    const baseTitle = mods.parseTitleParts(entry.title).base;
    for (let page = 1; page <= CINEMANA_PAGES; page++) {
      const res = await ctx.http.postForm(
        `${ctx.base}/wp-admin/admin-ajax.php`,
        { action: "typesense_search", q: baseTitle || entry.title, page: String(page) },
        { jar: ctx.jar, headers: { Referer: `${ctx.base}/` } },
      );
      if (res.status < 200 || res.status >= 300) break;
      const hits = mods.parseCinemanaSearch(res.body, ctx.base);
      if (!hits.length) break;
      const match = hits.find((hit) => {
        const parts = mods.parseTitleParts(hit.title);
        return parts.episode === episode && (parts.season == null || parts.season === season);
      });
      if (match) return idFromCinemanaUrl(match.url);
    }
    return null;
  }

  async function resolveCinemana(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("cinemana", ctx, async () => {
      const searchPage = async (query, page) => {
        const res = await ctx.http.postForm(
          `${ctx.base}/wp-admin/admin-ajax.php`,
          { action: "typesense_search", q: query, page: String(page) },
          {
            jar: ctx.jar,
            headers: { Referer: `${ctx.base}/`, "X-Requested-With": "XMLHttpRequest" },
          },
        );
        if (res.status < 200 || res.status >= 300) {
          throw httpError(`${ctx.base}/wp-admin/admin-ajax.php`, res.status);
        }
        return {
          hits: mods.parseCinemanaSearch(res.body, ctx.base),
          found: mods.parseCinemanaFound(res.body),
        };
      };

      // Typesense answers 48 hits per page; page 1 of a popular title opens
      // with unrelated rows, so the requested episode only appears further on.
      const search = async (query) => {
        const out = [];
        let found = null;
        for (let page = 1; page <= CINEMANA_PAGES; page++) {
          const result = await searchPage(query, page);
          if (result.found != null) found = result.found;
          out.push(...result.hits);
          if (result.hits.length < 48) break;
          if (found != null && out.length >= found) break;
        }
        return out;
      };

      ctx.report("search");
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      let selection = select(
        all,
        queries,
        {
          type,
          year: args.year,
          season: type === "tv" ? season : null,
          episode: type === "tv" ? episode : null,
          groupByBase: true,
        },
        ctx,
      );
      // When no post carries the requested season/episode, the series index
      // rendered on any episode page is the only way in: fall back to the best
      // base-title match.
      if (!selection.picked && !selection.ambiguous && type === "tv") {
        selection = select(all, queries, { type, year: args.year, groupByBase: true }, ctx);
      }
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      let entry = selection.picked;

      let postId = null;
      if (type === "tv") {
        const entryBase = mods.parseTitleParts(entry.title).base;
        const exact = all.find((candidate) => {
          const parts = mods.parseTitleParts(candidate.title, candidate.url);
          return (
            parts.base === entryBase &&
            parts.season === season &&
            parts.episode === episode
          );
        });
        if (exact) {
          entry = exact;
          postId = idFromCinemanaUrl(exact.url);
        }
        if (!postId) {
          ctx.report("episodes");
          postId = await cinemanaFindEpisode(ctx, entry, season, episode);
        }
      } else {
        postId = idFromCinemanaUrl(entry.url);
      }
      if (!postId) return null;

      ctx.report("stream");
      const serverRes = await ctx.http.postForm(
        `${ctx.base}/wp-content/themes/EEE/Inc/Ajax/Single/Server.php`,
        { post_id: postId },
        { jar: ctx.jar, headers: { Referer: `${ctx.base}/watch=${postId}/` } },
      );
      if (serverRes.status < 200 || serverRes.status >= 300) {
        throw httpError(`${ctx.base}/…/Server.php`, serverRes.status);
      }
      let parsed = mods.parseCinemanaServer(serverRes.body);
      if (parsed.type === "acm") {
        const embedHtml = await ctx.http.getText(parsed.url, { jar: ctx.jar });
        parsed = mods.parseCinemanaServer(embedHtml);
      }
      if (parsed.type !== "stream") return null;

      return {
        kind: parsed.kind,
        // The raw CDN URL is bound to the site's own egress IP (403 from the
        // app); the site's /cinema-stream proxy rewrites the whole HLS chain.
        url:
          parsed.kind === "m3u8" ? cinemanaProxy(ctx.base, parsed.url) : parsed.url,
        headers: {},
        followRedirects: true,
        matched: {
          title: entry.title,
          url: `${ctx.base}/watch=${postId}/`,
          id: postId,
        },
      };
    });
  }

  // ── Akwam ──────────────────────────────────────────────────────────────────

  /**
   * Best stream plus every quality the page offers.
   * The JSON-LD contentUrl is authoritative; the extra MP4 links on the page feed
   * the player's quality menu.
   */
  function akwamStream(html) {
    const qualities = mods
      .parseAkwamQualities(html)
      .map((entry) => ({ label: entry.label, url: entry.url }));
    const contentUrl = mods.parseAkwamContentUrl(html);
    if (!contentUrl && !qualities.length) return null;
    const url = contentUrl || qualities[0].url;
    const list = qualities.some((entry) => entry.url === url)
      ? qualities
      : [{ label: qualityLabel(url, 0), url }, ...qualities];
    return { url, qualities: list };
  }

  /**
   * Akwam's full title index (the `series-N.xml` / `movies-N.xml` sitemaps).
   * The relevance search is cheap but incomplete — it answers a multi-word
   * query with the newest entries — so the index is only downloaded when the
   * search cannot offer the wanted season or type. Cached for a day.
   */
  async function akwamIndexCandidates(ctx, type) {
    const key = type === "movie" ? "movies" : "series";
    const cached = ctx.cache?.get(`akwam:${key}`);
    if (cached?.value && now() - cached.at < AKWAM_INDEX_TTL) return cached.value;

    try {
      const indexUrl = `${ctx.base}/sitemap.xml`;
      const indexRes = await ctx.http.request(indexUrl, {
        jar: ctx.jar,
        maxBytes: 4 * 1024 * 1024,
      });
      if (indexRes.status < 200 || indexRes.status >= 300) {
        throw httpError(indexUrl, indexRes.status);
      }
      const children = mods
        .parseSitemapIndex(indexRes.body)
        .filter((url) => new RegExp(`/sitemap/${key}-\\d+\\.xml$`, "i").test(url));
      const out = [];
      for (const child of children) {
        const res = await ctx.http.request(child, {
          jar: ctx.jar,
          maxBytes: 16 * 1024 * 1024,
        });
        if (res.status < 200 || res.status >= 300) continue;
        out.push(...mods.parseAkwamSitemap(res.body, ctx.base));
      }
      if (!out.length) return [];
      ctx.cache?.set(`akwam:${key}`, out);
      log(`akwam: sitemap index → ${out.length} ${key}`);
      return out;
    } catch (error) {
      log(`akwam: sitemap index failed → ${error?.message || error}`);
      return [];
    }
  }

  /** True when the search results already contain something this run can use. */
  function akwamHasCandidate(candidates, type, season) {
    const typed = (candidates || []).filter((candidate) =>
      type === "movie" ? candidate.kind === "movie" : candidate.kind === "series",
    );
    if (!typed.length) return false;
    if (type !== "tv") return true;
    return typed.some(
      (candidate) => candidate.season == null || Number(candidate.season) === Number(season),
    );
  }

  async function resolveAkwam(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("akwam", ctx, async () => {
      const search = async (query) => {
        const html = await ctx.http.getText(
          `${ctx.base}/search?q=${encodeURIComponent(query)}`,
          { jar: ctx.jar, headers: { Referer: `${ctx.base}/` } },
        );
        return mods.parseAkwamSearch(html, ctx.base);
      };

      ctx.report("search");
      let candidates;
      if (args.candidate?.url) {
        candidates = [args.candidate];
      } else {
        // `/search?q=` answers in ~1.5 s with ~45 KB; the sitemap index is a
        // multi-megabyte download, so it is only paid for when the search
        // cannot offer the wanted type or season.
        candidates = await searchCandidates(ctx, args, search, { concurrency: 2 });
        if (!akwamHasCandidate(candidates, type, season)) {
          log("akwam: search has no usable entry → sitemap index");
          candidates = [...candidates, ...(await akwamIndexCandidates(ctx, type))];
        }
      }
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);
      const typed = all.filter((c) => (type === "movie" ? c.kind === "movie" : c.kind === "series"));
      const pool = typed.length ? typed : all;

      ctx.report("match");
      const selection = select(
        pool,
        queries,
        { type, year: args.year, groupByBase: true },
        ctx,
      );
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      let entry = selection.picked;

      if (type === "tv") {
        if (entry.season != null && Number(entry.season) !== season) {
          const entryBase = mods.parseTitleParts(entry.title).base;
          const alternative = pool.find(
            (candidate) =>
              Number(candidate.season) === season &&
              mods.parseTitleParts(candidate.title).base === entryBase,
          );
          if (!alternative) return null;
          entry = alternative;
        }

        ctx.report("episodes");
        const seriesHtml = await ctx.http.getText(entry.url, { jar: ctx.jar });
        const episodes = mods.parseAkwamEpisodes(seriesHtml, ctx.base);
        log(
          `akwam: series "${entry.title}" (season ${entry.season}) → ${episodes.length} episodes`,
        );
        const wanted = episodes.find((e) => e.number === episode);
        if (!wanted) {
          log(
            `akwam: episode ${episode} not in [${episodes
              .map((e) => e.number)
              .slice(0, 12)
              .join(",")}]`,
          );
          return null;
        }

        const episodeHtml = await ctx.http.getText(wanted.url, { jar: ctx.jar });
        const watchUrl = mods.parseAkwamWatchLink(episodeHtml, ctx.base);
        if (!watchUrl) {
          log("akwam: no /watch/ link on the episode page");
          return null;
        }

        ctx.report("stream");
        const watchHtml = await ctx.http.getText(watchUrl, { jar: ctx.jar });
        const stream = akwamStream(watchHtml);
        if (!stream) {
          log("akwam: no JSON-LD contentUrl on the watch page");
          return null;
        }
        log(`akwam: stream ${stream.url.slice(0, 80)} (${stream.qualities.length} qualities)`);

        return {
          kind: "mp4",
          url: stream.url,
          headers: {},
          followRedirects: true,
          qualities: stream.qualities.length > 1 ? stream.qualities : undefined,
          matched: { title: entry.title, url: watchUrl, id: entry.id ?? null },
        };
      }

      ctx.report("stream");
      const movieHtml = await ctx.http.getText(entry.url, { jar: ctx.jar });
      let stream = akwamStream(movieHtml);
      if (!stream) {
        // Movie pages carry no stream: they only link to a watch page.
        const watchLinks = mods.parseAkwamWatchLinks(movieHtml, ctx.base);
        log(`akwam: movie page exposes ${watchLinks.length} watch links`);
        for (const link of watchLinks.slice(0, 3)) {
          try {
            stream = akwamStream(await ctx.http.getText(link, { jar: ctx.jar }));
            if (stream) break;
          } catch {
            // try the next watch page
          }
        }
      }
      if (!stream) {
        log("akwam: no JSON-LD contentUrl on the movie or watch pages");
        return null;
      }
      log(`akwam: stream ${stream.url.slice(0, 80)} (${stream.qualities.length} qualities)`);
      return {
        kind: "mp4",
        url: stream.url,
        headers: {},
        followRedirects: true,
        qualities: stream.qualities.length > 1 ? stream.qualities : undefined,
        matched: { title: entry.title, url: entry.url, id: entry.id ?? null },
      };
    });
  }

  // ── AlooyTV ────────────────────────────────────────────────────────────────

  async function resolveAlooytv(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("alooytv", ctx, async () => {
      const headers = { Referer: `${ctx.base}/` };
      // The site renders its search page with JavaScript; the catalogue search
      // behind it is the theme's autocomplete endpoint.
      const search = async (query) => {
        const res = await ctx.http.request(
          `${ctx.base}/home/autocompleteajax?term=${encodeURIComponent(query)}`,
          {
            jar: ctx.jar,
            headers: {
              ...headers,
              "X-Requested-With": "XMLHttpRequest",
              Accept: "application/json",
            },
            maxBytes: 1024 * 1024,
          },
        );
        if (res.status < 200 || res.status >= 300) {
          throw httpError(`${ctx.base}/home/autocompleteajax`, res.status);
        }
        return mods.parseAlooyAutocomplete(res.body, ctx.base);
      };

      ctx.report("search");
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      const selection = select(
        all,
        queries,
        { type, year: args.year, groupByBase: true },
        ctx,
      );
      if (selection.ambiguous) {
        let picker = toPickerList(selection.ranked);
        if (type === "tv") {
          // One card per season, and sometimes one per language version: a card
          // of another season can never hold the requested episode, so it is
          // kept out of the choice unless nothing else is left.
          const compatible = toPickerList(
            selection.ranked.filter((entry) => {
              const number = entry.parts?.season ?? entry.candidate?.season ?? null;
              return number == null || Number(number) === season;
            }),
          );
          if (compatible.length) picker = compatible;
        }
        return { needsPicker: true, candidates: picker };
      }
      if (!selection.picked) return null;
      const entry = selection.picked;

      ctx.report("episodes");
      let pageUrl = entry.url;
      let watch = mods.parseAlooyWatch(
        await ctx.http.getText(pageUrl, { jar: ctx.jar, headers }),
      );

      log(
        `alooytv: "${entry.title}" → ${watch.sources.length} sources, seasons [${watch.seasons
          .map((s) => `${s.number}:${s.episodes.length}`)
          .join(", ")}]`,
      );
      if (type === "tv") {
        const block = pickSeason(watch.seasons, season);
        if (!block) {
          log(`alooytv: season ${season} not found`);
          return null;
        }
        const wanted = block.episodes.find((e) => e.number === episode);
        if (!wanted) {
          log(`alooytv: episode ${episode} not found`);
          return null;
        }
        pageUrl = mods.absoluteUrl(ctx.base, wanted.url);
        watch = mods.parseAlooyWatch(await ctx.http.getText(pageUrl, { jar: ctx.jar, headers }));
      }

      const source = watch.sources.find((url) => !mods.isTruncatedStreamUrl(url));
      if (!source) {
        log(`alooytv: no usable source in [${watch.sources.join(", ")}]`);
        return null;
      }

      ctx.report("stream");
      return {
        kind: "mp4",
        url: source,
        // The MP4 host 302s to an archive.org decoy video unless the site
        // Referer is present, and the redirect must never be followed.
        headers,
        followRedirects: false,
        // The file is a real MP4 served as image/jpeg with a .jpg name;
        // Chromium refuses that content type inside <video>.
        contentType: "video/mp4",
        matched: { title: entry.title, url: pageUrl },
      };
    });
  }

  // ── Wecima / Mycima (the arabseed + mycima themes) ─────────────────────────
  //
  // Both brands render the same blocks and need the same handling:
  //   * every page must be fetched with a same-origin Referer — Cloudflare
  //     answers a managed challenge (403 "Just a moment…") for a bare GET or a
  //     foreign Referer and 200 for any same-origin one;
  //   * a series page lists its seasons as `data-season` ids and loads the
  //     episode list of one season over AJAX (`Single/Episodes.php`);
  //   * the watch page lists its servers as `data-watch` URLs, which are either
  //     Wecima's own `?edn_player=` player or a govid.live wrapper that frames a
  //     third-party embed.

  /** Headers every request to these two sites needs. */
  const siteHeaders = (ctx, extra = {}) => ({ Referer: `${ctx.base}/`, ...extra });

  /** Streams a provider hands out as placeholders; they verify fine and play junk. */
  const DECOY_STREAM =
    /test-videos\.co\.uk|bigbuckbunny|sample-videos\.com|gtv-videos-bucket/i;

  const streamKind = (url) => (/\.m3u8(\?|$)/i.test(url) ? "m3u8" : "mp4");

  /**
   * The series page, already parsed: its season list, the episodes it renders
   * itself and the theme's AJAX endpoint. Cached for the session, so the next
   * episode of the same series reads it without a request.
   */
  async function seriesPage(ctx, url) {
    return remember(pageMemo, `series:${ctx.sourceId}:${url}`, async () => {
      const html = await ctx.http.getText(url, {
        jar: ctx.jar,
        headers: siteHeaders(ctx),
      });
      return {
        url,
        seasons: mods.parseWecimaSeasons(html, ctx.base),
        ownEpisodes: mods.parseWecimaEpisodes(html, ctx.base),
        ajax: mods.parseAjaxtConfig(html),
      };
    });
  }

  /**
   * The episode list of one season: the block the page renders itself when that
   * season is the active one, otherwise the theme's AJAX endpoint.
   */
  async function seasonEpisodes(ctx, page, seasonBlock) {
    if (seasonBlock?.active && page.ownEpisodes.length) return page.ownEpisodes;
    if (page.ajax && seasonBlock?.id) {
      const episodes = await remember(
        episodesMemo,
        `episodes:${ctx.sourceId}:${page.url}:${seasonBlock.id}`,
        async () => {
          const res = await ctx.http.postForm(
            `${page.ajax.ajaxBase}Single/Episodes.php`,
            { season: seasonBlock.id, post_id: page.ajax.postId },
            {
              jar: ctx.jar,
              headers: siteHeaders(ctx, {
                Origin: ctx.base,
                "X-Requested-With": "XMLHttpRequest",
                Accept: "text/html, */*; q=0.01",
              }),
            },
          );
          if (res.status < 200 || res.status >= 300) return [];
          return mods.parseWecimaEpisodes(res.body, ctx.base);
        },
      );
      if (episodes.length) return episodes;
    }
    // An inactive season with a failed AJAX request must never inherit the
    // active season's episode list.
    return page.seasons.length === 1 ? page.ownEpisodes : [];
  }

  /** The URL of one episode, reached through the series' own season list. */
  async function seriesEpisodeUrl(ctx, entry, season, episode) {
    const page = await seriesPage(ctx, entry.url);
    const seasons = page.seasons;
    const wanted = pickSeason(seasons, season);
    if (!wanted) {
      log(
        `${ctx.sourceId}: season ${season} not offered (${seasons.map((s) => s.number).join(", ") || "none"})`,
      );
      return null;
    }
    const episodes = await seasonEpisodes(ctx, page, wanted);
    const hit = (episodes || []).find((item) => Number(item.number) === Number(episode));
    if (!hit) {
      log(
        `${ctx.sourceId}: episode ${episode} not in season ${season} (${episodes.map((e) => e.number).join(",")})`,
      );
      return null;
    }
    return hit.url;
  }

  /**
   * Every stream one `data-watch` server can offer, best first.
   * A dead provider host is skipped, never fatal: several of them rotate
   * domains or disappear between runs.
   */
  async function serverStreams(ctx, serverUrl) {
    const out = [];
    const url = mods.unwrapMycimafsd(serverUrl);

    // Wecima's official server: the player page carries `const videoUrl`.
    if (/edn_player=/.test(url)) {
      try {
        const html = await ctx.http.getText(url, {
          jar: ctx.jar,
          headers: siteHeaders(ctx),
        });
        const video = mods.parseMycimaPlayer(html);
        if (video && !DECOY_STREAM.test(video)) {
          out.push({ kind: streamKind(video), url: video, headers: {} });
        }
      } catch (error) {
        log(`player page failed → ${error?.message || error}`);
      }
      return out;
    }

    const embeds = [];
    if (/govid\.live\/play\//i.test(url)) {
      try {
        const html = await ctx.http.getText(url, {
          jar: ctx.jar,
          headers: siteHeaders(ctx),
        });
        const iframe = mods.parseGovidIframe(html);
        if (iframe) embeds.push(iframe);
      } catch (error) {
        log(`govid wrapper failed → ${error?.message || error}`);
      }
    } else {
      embeds.push(url);
    }

    for (const embed of embeds) {
      // uqload serves the playable page on /embed-<id>.html; govid links to the
      // recaptcha form on /e/<id>.
      const targets = [mods.uqloadEmbedUrl(embed), embed].filter(Boolean);
      for (const target of targets) {
        let html;
        try {
          html = await ctx.http.getText(target, {
            jar: ctx.jar,
            headers: siteHeaders(ctx),
          });
        } catch (error) {
          log(`embed ${target} failed → ${error?.message || error}`);
          continue;
        }
        const hex = mods.parseGovidHex(html);
        if (hex && !DECOY_STREAM.test(hex)) {
          // govid only serves this playlist to the embed page itself
          out.push({ kind: "m3u8", url: hex, headers: { Referer: target } });
        }
        const packed = mods.parseOkstreamEmbed(html);
        if (packed?.url && !DECOY_STREAM.test(packed.url)) {
          out.push({ kind: "m3u8", url: packed.url, headers: {} });
        }
        for (const link of mods.parsePackedLinks(html)) {
          if (!DECOY_STREAM.test(link)) out.push({ kind: "m3u8", url: link, headers: {} });
        }
        const video = mods.parseMycimaPlayer(html);
        if (video && !DECOY_STREAM.test(video)) {
          out.push({ kind: streamKind(video), url: video, headers: {} });
        }
      }
    }
    return out;
  }

  // Provider tokens and ordering change on every read. Use the server name
  // and disambiguate duplicate names within the page.
  function identifyServers(rows) {
    const counts = new Map();
    return rows.map((row, index) => {
      const label = String(row.label || `Server ${index + 1}`).trim().slice(0, 90);
      const key = label.toLowerCase();
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      return { ...row, id: `${key.length}:${key}:${n}`, label: n === 1 ? label : `${label} (${n})` };
    });
  }

  const verifiedStreams = new WeakSet();
  function watchServerList(html) {
    return identifyServers(mods.parseWatchServerList(html));
  }

  /**
   * Watch page → the first server that actually serves a playable stream.
   * The whole list travels with the result so the player can offer the others,
   * and `only` resolves one named server instead of the first working one.
   */
  async function resolveWatchPage(ctx, pageUrl, entry, only = null) {
    const html = await ctx.http.getText(pageUrl, {
      jar: ctx.jar,
      headers: siteHeaders(ctx),
    });
    const servers = watchServerList(html);
    if (!servers.length) {
      log(`${ctx.sourceId}: no data-watch servers on ${pageUrl}`);
      return null;
    }
    const wanted = only == null ? servers : servers.filter(server => server.id === only);
    for (const server of wanted) {
      const candidates = await serverStreams(ctx, server.url);
      for (const candidate of candidates) {
        const result = {
          kind: candidate.kind,
          url: candidate.url,
          headers: candidate.headers || {},
          followRedirects: true,
          matched: { title: entry?.title ?? null, url: pageUrl },
          pageUrl,
          servers,
          serverId: server.id,
          serverLabel: server.label,
        };
        if (await verifyStream(result, ctx)) {
          verifiedStreams.add(result);
          return result;
        }
        log(`${ctx.sourceId}: rejected stream from ${server.label}`);
      }
    }
    return null;
  }

  async function resolveWecima(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("wecima", ctx, async () => {
      ctx.report("search");
      // The nonce lives on the home page; it is the same for every episode.
      const config = await remember(pageMemo, `wecima:nonce:${ctx.base}`, async () => {
        const home = await ctx.http.getText(`${ctx.base}/`, {
          jar: ctx.jar,
          headers: siteHeaders(ctx),
        });
        const parsed = mods.parseWecimaNonce(home);
        if (!parsed) throw new Error("wecima search endpoint not found");
        return parsed;
      });

      // The live search is AND-style (a season-qualified query returns nothing)
      // and caps at 8 items, so it only ever receives the bare titles.
      const bare = args.bareQueries?.length ? args.bareQueries : queries;
      const search = async (query) => {
        const hits = [];
        const res = await ctx.http.postForm(
          config.ajax,
          { action: "wecima_live_search", nonce: config.nonce, q: query },
          {
            jar: ctx.jar,
            headers: siteHeaders(ctx, { "X-Requested-With": "XMLHttpRequest" }),
          },
        );
        if (res.status < 200 || res.status >= 300) throw httpError(config.ajax, res.status);
        hits.push(...mods.parseWecimaSearch(res.body));

        // The WP REST search needs no nonce and is not capped at 8 items, so a
        // title the live index misses is still found.
        try {
          const rest = await ctx.http.getText(
            `${ctx.base}/wp-json/wp/v2/search?search=${encodeURIComponent(query)}&per_page=20`,
            { jar: ctx.jar, headers: siteHeaders(ctx) },
          );
          hits.push(...mods.parseWecimaRestSearch(rest));
        } catch (error) {
          log(`wecima rest search failed → ${error?.message || error}`);
        }
        return hits;
      };

      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, { ...args, queries: bare }, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      const selection = select(
        all,
        queries,
        { type, year: args.year, groupByBase: true },
        ctx,
      );
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      const entry = selection.picked;

      let pageUrl = entry.url;
      if (type === "tv") {
        // Only a post that names the season *and* the episode is played as-is:
        // Wecima truncates its slugs and sometimes titles them inconsistently,
        // so the site's own season list is the authority.
        const parts = mods.parseTitleParts(entry.title, entry.url);
        if (!(parts.season === season && parts.episode === episode)) {
          ctx.report("episodes");
          pageUrl = await seriesEpisodeUrl(ctx, entry, season, episode);
          if (!pageUrl) return null;
        }
      }

      ctx.report("stream");
      return resolveWatchPage(ctx, pageUrl, entry);
    });
  }

  // ── Mycima ─────────────────────────────────────────────────────────────────

  async function resolveMycima(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("mycima", ctx, async () => {
      // GET on /filtering/ is Cloudflare-403; the POST form is the search.
      const search = async (query) => {
        const res = await ctx.http.postForm(
          `${ctx.base}/filtering/`,
          { keywords: mods.searchSafeQuery(query) || query },
          {
            jar: ctx.jar,
            headers: siteHeaders(ctx, {
              Origin: ctx.base,
              "X-Requested-With": "XMLHttpRequest",
              Accept: "text/html, */*; q=0.01",
            }),
            maxBytes: 4 * 1024 * 1024,
          },
        );
        if (res.status < 200 || res.status >= 300) {
          throw httpError(`${ctx.base}/filtering/`, res.status);
        }
        return mods.parseMycimaSearch(res.body, ctx.base);
      };

      ctx.report("search");
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      const strict = {
        type,
        year: args.year,
        season: type === "tv" ? season : null,
        episode: type === "tv" ? episode : null,
        groupByBase: type === "tv",
      };
      let selection = select(all, queries, strict, ctx);
      if (!selection.picked && !selection.ambiguous && type === "tv") {
        // Mycima publishes one post per episode and the search is newest-first:
        // when it did not return the requested episode, any page of the same
        // series still carries the season list that leads to it.
        selection = select(all, queries, { type, year: args.year, groupByBase: true }, ctx);
      }
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      let entry = selection.picked;

      let pageUrl = entry.url;
      if (type === "tv") {
        const entryBase = mods.parseTitleParts(entry.title, entry.url).base;
        const exact = all.find((candidate) => {
          const parts = mods.parseTitleParts(candidate.title, candidate.url);
          return (
            parts.base === entryBase &&
            parts.episode === episode &&
            (parts.season == null || parts.season === season)
          );
        });
        if (exact) entry = exact;
        // Only a post that names the season *and* the episode is played as-is;
        // an unlabelled episode page may belong to another season.
        const parts = mods.parseTitleParts(entry.title, entry.url);
        if (parts.season === season && parts.episode === episode) {
          pageUrl = entry.url;
        } else {
          ctx.report("episodes");
          pageUrl = await seriesEpisodeUrl(ctx, entry, season, episode);
          if (!pageUrl) {
            log(`mycima: "${entry.title}" has no S${season}E${episode} page`);
            return null;
          }
        }
      }

      ctx.report("stream");
      return resolveWatchPage(ctx, pageUrl, entry);
    });
  }

  // ── FaselHD ────────────────────────────────────────────────────────────────
  // The m3u8 lives inside a JW Player config that the player page builds at
  // runtime (obfuscated, `preload: "none"`), so no HTTP-only extraction exists.
  // The resolver returns the player URL and the renderer reads the config from
  // the real webview, then plays the stream in the app's own player.

  /**
   * A FaselHD page, retried through its rate limit.
   * The host answers 429 after a burst of searches and recovers in seconds; a
   * page that is rate-limited must not look like a title that is not there.
   */
  /**
   * The site serves its episode pages from a cache, and the player token in a
   * cached page has already expired ("Token Expired" on a black player). A
   * unique query makes the edge answer with a page that carries a live token.
   */
  function freshPage(url) {
    try {
      const parsed = new URL(url);
      parsed.searchParams.set("_cb", String(Date.now()));
      return parsed.href;
    } catch {
      return url;
    }
  }

  /** The players of a FaselHD episode page, with ids and the page's own names. */
  function faselServerList(html, base) {
    return identifyServers(mods.parseFaselServerList(html, base));
  }

  async function faselGetText(ctx, url) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await ctx.http.getText(url, { jar: ctx.jar });
      } catch (error) {
        if (error?.status !== 429 || attempt === 2) throw error;
        await sleep(1500 * (attempt + 1));
      }
    }
    throw new Error("unreachable");
  }

  /**
   * The episode of one season page, or null when the page is another season.
   * A page whose episode slugs carry no ordinal still belongs to exactly one
   * season, and playing another season's page would answer a different
   * question, so the page's own season is read before its episodes are used.
   */
  function faselEpisodeOn(html, base, season, episode, { linkSeason = null, ambiguousSeason = false } = {}) {
    const rows = mods.parseFaselDirectEpisodes(html, base);
    const exact = rows.find(e => e.number === episode && e.season === season);
    if (exact) return exact.url;
    const pageSeason = mods.parseFaselPageSeason(html, base);
    if (pageSeason != null && pageSeason !== season) return null;
    if (rows.some(e => e.season != null && e.season !== season)) return null;
    if (pageSeason == null && (ambiguousSeason || linkSeason !== season)) return null;
    return rows.find(e => e.number === episode && e.season == null)?.url ?? null;
  }

  /**
   * The episode page of a season, across every seasons page the search offered
   * for this title: a hub links to its seasons, a single-season page renders
   * its episodes itself, and the best-scoring hit is not always the season the
   * viewer asked for.
   *
   * A season link whose slug carries no ordinal ("/series/dexter-resurrection"
   * is season 1 of a two-season show) cannot be numbered from the hub, so it is
   * read and the page decides which season it is.
   */
  async function faselEpisodePage(ctx, pages, season, episode) {
    const tried = new Set();
    for (const page of pages) {
      if (!page?.url || tried.has(page.url)) continue;
      tried.add(page.url);
      let html;
      try {
        html = await faselGetText(ctx, page.url);
      } catch {
        continue;
      }

      const links = mods.parseFaselSeasons(html, ctx.base);
      const exact = pickSeason(links, season);
      const order = [
        ...(exact ? [exact] : []),
        ...links.filter((link) => link !== exact && link.number == null),
      ];
      for (const link of order) {
        if (!link?.url || link.url === page.url) continue;
        let seasonHtml;
        try {
          seasonHtml = await faselGetText(ctx, link.url);
        } catch {
          continue;
        }
        const found = faselEpisodeOn(seasonHtml, ctx.base, season, episode, {
          linkSeason: link.number,
          ambiguousSeason: links.length > 1 && link.number == null,
        });
        if (found) return found;
      }

      const direct = faselEpisodeOn(html, ctx.base, season, episode);
      if (direct) return direct;
    }
    return null;
  }

  async function resolveFaselhd(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("faselhd", ctx, async () => {
      // The endpoint answers 429 after ~8 rapid calls and recovers in seconds.
      const search = async (query) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          await throttle("faselhd", FASELHD_MIN_GAP_MS);
          const res = await ctx.http.postForm(
            `${ctx.base}/wp-admin/admin-ajax.php`,
            { action: "dtc_live", trsearch: query },
            {
              jar: ctx.jar,
              headers: { Referer: `${ctx.base}/`, "X-Requested-With": "XMLHttpRequest" },
            },
          );
          if (res.status === 429) {
            await sleep(2000 * (attempt + 1));
            continue;
          }
          if (res.status < 200 || res.status >= 300) {
            throw httpError(`${ctx.base}/wp-admin/admin-ajax.php`, res.status);
          }
          return mods.parseFaselSearch(res.body, ctx.base);
        }
        return [];
      };

      ctx.report("search");
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search, { concurrency: 1 });
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      const selection = select(
        all,
        queries,
        { type, year: args.year, groupByBase: true },
        ctx,
      );
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      const entry = selection.picked;

      let pageUrl = entry.url;
      if (type === "tv") {
        ctx.report("episodes");
        const entryBase = mods.parseTitleParts(entry.title).base;
        const seasonPages = [
          ...(entry.kind === "seasons" ? [entry] : []),
          ...all.filter(
            (candidate) =>
              candidate.kind === "seasons" &&
              candidate.url !== entry.url &&
              mods.parseTitleParts(candidate.title).base === entryBase,
          ),
        ];
        const found = seasonPages.length
          ? await faselEpisodePage(ctx, seasonPages, season, episode)
          : matchesEpisode(entry, season, episode)
            ? entry.url
            : null;
        if (!found) return null;
        pageUrl = found;
      }

      ctx.report("stream");
      const pageHtml = await faselGetText(ctx, freshPage(pageUrl));
      const servers = faselServerList(pageHtml, ctx.base);
      if (!servers.length) return null;

      return {
        kind: "webview",
        url: servers[0].url,
        // The page offers several servers; one whose token has expired is
        // replaced by the next one instead of leaving a black player.
        servers,
        serverId: servers[0].id,
        serverLabel: servers[0].label,
        pageUrl,
        headers: {},
        followRedirects: true,
        matched: { title: entry.title, url: pageUrl },
      };
    });
  }

  // ── Lodynet ────────────────────────────────────────────────────────────────

  /** `/?s=` → `/search/<query>/`, plus `/page/<n>/`. */
  async function wordpressSearch(ctx, parse, pages) {
    return async (query) => {
      const first = await ctx.http.request(`${ctx.base}/?s=${encodeURIComponent(query)}`, {
        jar: ctx.jar,
        headers: { Referer: `${ctx.base}/` },
        maxBytes: 4 * 1024 * 1024,
      });
      if (first.status < 200 || first.status >= 300) {
        throw httpError(`${ctx.base}/?s=`, first.status);
      }
      const out = parse(first.body, ctx.base);
      for (let page = 2; page <= pages; page++) {
        const pageUrl = `${first.url.replace(/\/+$/, "")}/page/${page}/`;
        try {
          const res = await ctx.http.request(pageUrl, {
            jar: ctx.jar,
            headers: { Referer: `${ctx.base}/` },
            maxBytes: 4 * 1024 * 1024,
          });
          if (res.status < 200 || res.status >= 300) break;
          const hits = parse(res.body, ctx.base);
          if (!hits.length) break;
          out.push(...hits);
        } catch {
          break;
        }
      }
      return out;
    };
  }

  async function resolveLodynet(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("lodynet", ctx, async () => {
      ctx.report("search");
      const search = await wordpressSearch(ctx, mods.parseLodynetSearchPage, LODYNET_PAGES);
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      const selection = select(
        all,
        queries,
        {
          type,
          year: args.year,
          season: type === "tv" ? season : null,
          episode: type === "tv" ? episode : null,
          groupByBase: type === "tv",
        },
        ctx,
      );
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      const entry = selection.picked;
      if (type === "tv" && !matchesEpisode(entry, season, episode)) {
        log(`lodynet: "${entry.title}" is not S${season}E${episode}`);
        return null;
      }

      ctx.report("stream");
      const pageHtml = await ctx.http.getText(entry.url, { jar: ctx.jar });
      const servers = mods.parseLodynetServers(pageHtml);
      const vinovo = servers.find((s) => s.url && /vinovo\./i.test(s.url));
      if (!vinovo) return null;

      const stream = await resolveVinovo(vinovo.url, ctx);
      if (!stream) return null;
      return { ...stream, matched: { title: entry.title, url: entry.url } };
    });
  }

  // ── Shahid4u ───────────────────────────────────────────────────────────────

  /**
   * Server names differ per post (`ok`, `earnvids`, `fsdcmo`, `uqload`,
   * `vinovo`, …). The order below is the one that resolves without JavaScript
   * most often; anything unknown keeps its own order behind these.
   */
  const SHAHID_SERVER_ORDER = [
    "earnvids",
    "fsdcmo",
    "uqload",
    "vinovo",
    "ok",
    "embedv",
    "vudeo",
    "luluvdo",
    "stmruby",
  ];

  /**
   * Embed page → stream. `vinovo` keeps its own API; `uqload` needs the
   * `/dl` form post before the player config is in the page; every other host
   * (fastvid.cam, fastved.cam, …) serves a packed JW config directly.
   * The candidates are returned best-first so `verifyWithQualities` can walk
   * them when the first one is dead.
   */
  async function resolveShahidEmbed(embedUrl, ctx, watchUrl) {
    if (!embedUrl) return null;
    if (mods.parseVinovoCode(embedUrl)) return resolveVinovo(embedUrl, ctx);

    const headers = { Referer: watchUrl };
    let body = "";
    let base = embedUrl;

    const uqload = embedUrl.match(/^https?:\/\/([^/]*uqload[^/]*)\/e\/([A-Za-z0-9]+)\.html/i);
    if (uqload) {
      const origin = `https://${uqload[1]}`;
      const res = await ctx.http.request(`${origin}/dl`, {
        jar: ctx.jar,
        method: "POST",
        body: new URLSearchParams({
          op: "embed",
          file_code: uqload[2],
          auto: "1",
          referer: watchUrl,
        }).toString(),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Referer: embedUrl,
          Origin: origin,
        },
        maxBytes: 4 * 1024 * 1024,
      });
      if (res.status < 200 || res.status >= 300) return null;
      body = res.body;
      base = `${origin}/`;
    } else {
      const res = await ctx.http.request(embedUrl, {
        jar: ctx.jar,
        headers,
        maxBytes: 4 * 1024 * 1024,
      });
      if (res.status < 200 || res.status >= 300) return null;
      body = res.body;
      base = res.url || embedUrl;
    }

    const urls = mods.parsePackedStreams(body, base);
    if (!urls.length) return null;
    const [url, ...rest] = urls;
    return {
      kind: "m3u8",
      url,
      // hls3 (`master.txt`) answers 404 without the site Referer.
      headers,
      followRedirects: true,
      qualities: rest.length ? rest.map((entry) => ({ label: null, url: entry })) : undefined,
    };
  }

  /**
   * The watch page's own servers: honey tokens removed, best-ranked first.
   * The page is fetched unless its HTML is already in hand.
   */
  async function shahidWatchServers(ctx, watchUrl, { html = null, referer = null } = {}) {
    const watchHtml =
      html ??
      (await ctx.http.getText(watchUrl, {
        jar: ctx.jar,
        headers: { Referer: referer || `${ctx.base}/` },
      }));
    const meta = mods.parseShahidWatchMeta(watchHtml);
    log(
      `shahid4u: meta key=${!!meta.key} csrf=${!!meta.csrf} resolve=${meta.resolveUrl} servers=[${meta.servers
        .map((s) => s.name)
        .join(",")}] honey=${meta.honeyTokens.length}`,
    );
    if (!meta.key || !meta.csrf || !meta.resolveUrl) return { meta, servers: [] };
    // A `data-honeytoken` token is a trap: using it kills the session.
    const honey = new Set(meta.honeyTokens);
    const rank = (name) => {
      const index = SHAHID_SERVER_ORDER.indexOf(String(name || "").toLowerCase());
      return index === -1 ? SHAHID_SERVER_ORDER.length : index;
    };
    const servers = meta.servers
      .filter((server) => server?.resolve_token && !honey.has(server.resolve_token))
      .sort((a, b) => rank(a.name) - rank(b.name));
    return { meta, servers };
  }

  const shahidServerId = (server) => String(server?.id ?? server?.name ?? "").toLowerCase();

  /** One shahid4u server → its stream candidate, or null. */
  async function shahidServerStream(ctx, meta, server, watchUrl) {
    let payload = null;
    try {
      const resolveRes = await ctx.http.postJson(
        meta.resolveUrl,
        { key: meta.key, token: server.resolve_token, human_signal: null },
        {
          jar: ctx.jar,
          headers: {
            "X-CSRF-TOKEN": meta.csrf,
            "X-Requested-With": "XMLHttpRequest",
            "X-FP-Event-ID": String(now()),
            Origin: ctx.base,
            Referer: watchUrl,
          },
        },
      );
      payload = JSON.parse(resolveRes.body);
    } catch (error) {
      log(`shahid4u: ${server.name} resolve failed → ${error?.message || error}`);
      return null;
    }
    if (!payload?.ok || !payload.url) return null;

    let embedUrl = null;
    try {
      const wrapperHtml = await ctx.http.getText(`${ctx.base}${payload.url}`, {
        jar: ctx.jar,
        headers: { Referer: watchUrl },
      });
      embedUrl = mods.parseShahidWrapper(wrapperHtml);
    } catch (error) {
      log(`shahid4u: ${server.name} wrapper failed → ${error?.message || error}`);
      return null;
    }
    if (!embedUrl) return null;

    try {
      const stream = await resolveShahidEmbed(embedUrl, ctx, watchUrl);
      if (!stream) {
        log(`shahid4u: ${server.name} exposes no extractable stream (${embedUrl})`);
        return null;
      }
      return stream;
    } catch (error) {
      log(`shahid4u: ${server.name} embed failed → ${error?.message || error}`);
      return null;
    }
  }

  async function resolveShahid4u(args, ctx) {
    const { type, queries } = args;
    const season = Number(args.season ?? 1);
    const episode = Number(args.episode ?? 1);

    return withBase("shahid4u", ctx, async () => {
      ctx.report("search");
      // The Laravel build serves its search at `/search?s=`; `/?s=` answers
      // with the homepage and therefore never returns a hit.
      const search = async (query) => {
        const res = await ctx.http.request(`${ctx.base}/search?s=${encodeURIComponent(query)}`, {
          jar: ctx.jar,
          headers: { Referer: `${ctx.base}/` },
          maxBytes: 4 * 1024 * 1024,
        });
        if (res.status < 200 || res.status >= 300) {
          throw httpError(`${ctx.base}/search?s=`, res.status);
        }
        return mods.parseShahidSearch(res.body, ctx.base);
      };
      const candidates = args.candidate?.url
        ? [args.candidate]
        : await searchCandidates(ctx, args, search);
      if (!candidates.length) return null;
      const all = mods.dedupeCandidates(candidates);

      ctx.report("match");
      let selection = select(
        all,
        queries,
        {
          type,
          year: args.year,
          season: type === "tv" ? season : null,
          episode: type === "tv" ? episode : null,
          groupByBase: type === "tv",
        },
        ctx,
      );
      // Every episode page renders the whole season list, so a card from
      // another episode is still a way in: fall back to the best base-title
      // match.
      if (!selection.picked && !selection.ambiguous && type === "tv") {
        selection = select(
          all,
          queries,
          { type, year: args.year, groupByBase: true },
          ctx,
        );
      }
      if (selection.ambiguous) {
        return { needsPicker: true, candidates: toPickerList(selection.ranked) };
      }
      if (!selection.picked) return null;
      const entry = selection.picked;

      ctx.report("episodes");
      let pageUrl = entry.url;
      // The entry page lists the episodes; it is the same for every episode of
      // the series, so it is read once per session.
      const entryHtml = await remember(pageMemo, `shahid4u:entry:${entry.url}`, () =>
        ctx.http.getText(entry.url, {
          jar: ctx.jar,
          headers: { Referer: `${ctx.base}/` },
        }),
      );
      if (type === "tv") {
        const parts = mods.parseTitleParts(entry.title, entry.url);
        const contradicts =
          parts.episode != null && Number(parts.episode) !== episode
            ? true
            : parts.season != null && Number(parts.season) !== season;
        if (contradicts) {
          const episodes = [
            ...mods.parseShahidEpisodeList(entryHtml, ctx.base),
            ...mods.parseShahidEpisodes(entryHtml, ctx.base),
          ];
          const wanted = episodes.find((e) => {
            const listedSeason = mods.parseTitleParts(e.title, e.url).season ?? parts.season;
            return Number(e.number) === episode && (listedSeason == null || listedSeason === season);
          });
          if (!wanted) {
            log(`shahid4u: "${entry.title}" is not S${season}E${episode}`);
            return null;
          }
          pageUrl = wanted.url;
        }
      }

      const pageHtml =
        pageUrl === entry.url
          ? entryHtml
          : await remember(pageMemo, `shahid4u:page:${pageUrl}`, () =>
              ctx.http.getText(pageUrl, {
                jar: ctx.jar,
                headers: { Referer: `${ctx.base}/` },
              }),
            );
      const watchUrl = /\/watch\//.test(pageUrl)
        ? pageUrl
        : mods.parseShahidWatchLink(pageHtml, ctx.base);
      log(`shahid4u: entry ${pageUrl} → watch ${watchUrl}`);
      if (!watchUrl) return null;

      const { meta, servers } = await shahidWatchServers(ctx, watchUrl, {
        html: watchUrl === pageUrl ? pageHtml : null,
        referer: pageUrl,
      });
      if (!servers.length) return null;

      ctx.report("stream");
      const list = servers.map((server) => ({
        id: shahidServerId(server),
        label: server.name,
        url: watchUrl,
      }));
      for (const server of servers) {
        const candidate = await shahidServerStream(ctx, meta, server, watchUrl);
        const stream = candidate && await verifyWithQualities(candidate, ctx);
        if (!stream) continue;
        const result = {
          ...stream,
          matched: { title: entry.title, url: watchUrl },
          pageUrl: watchUrl,
          servers: list,
          serverId: shahidServerId(server),
          serverLabel: server.name,
        };
        verifiedStreams.add(result);
        return result;
      }
      return null;
    });
  }

  // ── Registry ───────────────────────────────────────────────────────────────

  const SOURCES = {
    cinemana: resolveCinemana,
    akwam: resolveAkwam,
    alooytv: resolveAlooytv,
    wecima: resolveWecima,
    mycima: resolveMycima,
    faselhd: resolveFaselhd,
    lodynet: resolveLodynet,
    shahid4u: resolveShahid4u,
  };

  const SOURCE_IDS = Object.keys(SOURCES);

  /**
   * Confirm a resolved stream is actually fetchable from this machine.
   * Several providers hand out tokens that are time-bound or bound to another
   * IP, and a dead stream must fail over instead of leaving a broken player on
   * screen.
   */
  async function verifyStream(result, ctx) {
    const headers = result.headers || {};
    const followRedirects = result.followRedirects !== false;
    const alive = (status) => status === 200 || status === 206;
    // A 3xx is not proof of a dead stream: the ranged GET below follows it when
    // the source allows redirects.
    const undecided = (status) =>
      status === 403 || status === 405 || status === 501 || (status >= 300 && status < 400);

    try {
      if (result.kind === "mp4") {
        // HEAD first: cheap, no body. Some CDNs reject HEAD, so fall back to a
        // ranged GET; a CDN that ignores Range and streams the whole file is
        // still a live stream.
        try {
          const head = await http.request(result.url, {
            jar: ctx.jar,
            headers,
            method: "HEAD",
            followRedirects,
            maxBytes: 4096,
          });
          if (alive(head.status)) return true;
          if (!undecided(head.status)) return false;
        } catch {
          // fall through to the ranged GET
        }
        try {
          const res = await http.request(result.url, {
            jar: ctx.jar,
            headers: { ...headers, Range: "bytes=0-1" },
            followRedirects,
            maxBytes: 65536,
          });
          if (alive(res.status)) return true;
          // The player refuses to follow redirects for this source, so a
          // redirect here means the player would show nothing.
          return false;
        } catch (error) {
          return alive(error?.status) && /too large/i.test(String(error?.message || ""));
        }
      }

      if (result.kind === "m3u8") {
        const master = await http.request(result.url, {
          jar: ctx.jar,
          headers,
          maxBytes: 1000000,
        });
        if (master.status < 200 || master.status >= 300) return false;
        // HLS tags distinguish master and media playlists even for extensionless URLs.
        const firstUri = body => body.split(/\r?\n/).map(line => line.trim())
          .find(line => line && !line.startsWith("#"));
        let media = master;
        if (!master.body.trimStart().startsWith("#EXTM3U")) return false;
        if (/^#EXT-X-STREAM-INF:/m.test(master.body)) {
          const variant = firstUri(master.body);
          if (!variant) return false;
          media = await http.request(new URL(variant, master.url).href, {
            jar: ctx.jar, headers, maxBytes: 1000000,
          });
          if (!alive(media.status) || !media.body.trimStart().startsWith("#EXTM3U")) return false;
        }
        const segment = firstUri(media.body);
        if (!segment || !/^#EXTINF:/m.test(media.body)) return false;
        try {
          const segRes = await http.request(new URL(segment, media.url).href, {
            jar: ctx.jar,
            headers: { ...headers, Range: "bytes=0-1" },
            maxBytes: 65536,
          });
          return alive(segRes.status);
        } catch (error) {
          return alive(error?.status) && /too large/i.test(String(error?.message || ""));
        }
      }

      // "webview" streams are built at runtime by the provider's own player
      return true;
    } catch (error) {
      log(`verify failed: ${error?.message || error}`);
      return false;
    }
  }

  /**
   * Verify the resolved stream, falling back to another quality the provider
   * offered when the first one is dead.
   */
  async function verifyWithQualities(result, ctx) {
    if (verifiedStreams.has(result)) return result;
    if (await verifyStream(result, ctx)) return result;
    for (const quality of result.qualities || []) {
      if (!quality?.url || quality.url === result.url) continue;
      const candidate = { ...result, url: quality.url };
      if (await verifyStream(candidate, ctx)) return candidate;
    }
    return null;
  }

  /**
   * Resolve a playable stream for a TMDB title.
   * @param {{sourceId: string, type: "movie"|"tv", title?: string, originalTitle?: string,
   *          altTitles?: string[], year?: number|string|null, season?: number|null,
   *          episode?: number|null,
   *          candidate?: {url: string, title?: string, kind?: string|null, season?: number|null}}} args
   * @param {{jar?: Map, report?: (stage: string) => void}} [context]
   */
  async function resolveArabicSource(args, context = {}) {
    const sourceId = String(args?.sourceId || "");
    const resolver = SOURCES[sourceId];
    if (!Object.hasOwn(SOURCES, sourceId)) return { ok: false, error: `Unknown source: ${sourceId}` };
    if (!providers.isEnabled(sourceId)) {
      return { ok: false, error: `${sourceId} is turned off` };
    }

    const isTv = args?.type === "tv";
    // TMDB's alternative titles for the same work: these sites index a show
    // under the name its own audience uses (93% of Akwam's series index is
    // Arabic-titled), and an English query can never match those.
    const altTitles = (Array.isArray(args?.altTitles) ? args.altTitles : [])
      .map((value) => String(value ?? "").trim())
      .filter(Boolean)
      .slice(0, 6);
    const base = {
      title: args?.title,
      originalTitle: args?.originalTitle,
      year: args?.year,
      season: isTv ? args?.season : null,
      episode: isTv ? args?.episode : null,
    };
    const queries = mods.buildQueryTitles(base);
    const allQueries = mods.buildQueryTitles({ ...base, altTitles });
    const bareQueries = mods.buildBareQueryTitles(base);
    const allBareQueries = mods.buildBareQueryTitles({ ...base, altTitles });
    if (!queries.length && !args?.candidate?.url) {
      return { ok: false, error: "Missing title" };
    }
    // How many leading queries are the title the viewer asked for.
    const primaryCount = new Set(
      [args?.originalTitle, args?.title]
        .map((value) => String(value ?? "").trim())
        .filter(Boolean),
    ).size;

    /** One pass: resolve, verify, and retry the provider's own alternates. */
    const runPass = async (passQueries, passBare, { usePool = true } = {}) => {
      const ctx = createContext(context, sourceId);
      ctx.userPicked = args?.candidate?.url || null;
      ctx.primaryQueries = primaryCount;
      ctx.usePool = usePool;

      let result = await resolver({ ...args, queries: passQueries, bareQueries: passBare }, ctx);
      const tried = new Set();
      if (ctx.pickedUrl) tried.add(ctx.pickedUrl);
      let attempt = 0;
      let sawStream = !!result && !result.needsPicker;

      for (;;) {
        if (result?.needsPicker) {
          return {
            ok: false,
            needsPicker: true,
            candidates: result.candidates || [],
            sawStream,
          };
        }
        const verified = result ? await verifyWithQualities(result, ctx) : null;
        if (verified) return { ok: true, source: sourceId, ...verified, sawStream };

        // Dead stream (expired / IP-bound token, broken post) or no usable entry:
        // try the next best title this provider offered, never an unrelated one.
        const next = pickNextAlternate(ctx.alternates, tried, args);
        if (!next || attempt >= MAX_RETRIES) break;
        tried.add(next.url);
        attempt += 1;
        ctx.userPicked = null;
        log(`${sourceId}: retrying with "${next.title}" (score ${next.score})`);
        result = await resolver(
          { ...args, queries: passQueries, bareQueries: passBare, candidate: next },
          ctx,
        );
        if (result && !result.needsPicker) sawStream = true;
      }

      // Candidates kept from an earlier episode that lead nowhere are dropped
      // and searched again, once.
      if (ctx.poolKey && usePool) {
        poolMemo.remove(ctx.poolKey);
        log(`${sourceId}: cached candidates led nowhere, searching again`);
        return runPass(passQueries, passBare, { usePool: false });
      }

      return { ok: false, error: "No playable stream found", sawStream };
    };

    const strip = ({ sawStream: _sawStream, ...rest }) => rest;

    try {
      const first = await runPass(queries, bareQueries);
      // A title the provider does not carry under the name the viewer knows is
      // looked up again under the names its own audience uses. A dead stream
      // or an explicit pick is never retried this way.
      const retryWithAltNames =
        !first.ok &&
        !first.needsPicker &&
        !first.sawStream &&
        altTitles.length > 0 &&
        !args?.candidate?.url;
      if (!retryWithAltNames) return strip(first);
      log(`${sourceId}: retrying with the provider's own titles (${altTitles.join(" / ")})`);
      return strip(await runPass(allQueries, allBareQueries));
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 200) };
    }
  }

  // ── Internal servers (the ones a provider's own watch page offers) ─────────
  //
  // A watch page lists several servers; the resolver plays the first one that
  // serves a stream and hands the whole list to the player, so the viewer can
  // switch. These two calls re-read that page and resolve one named server.

  /** The origin of a page URL, or null. */
  const originOf = (url) => {
    try {
      return new URL(url).origin;
    } catch {
      return null;
    }
  };

  /** A context pinned to the origin of the page, which is all a server needs. */
  function pageContext(sourceId, url) {
    const origin = originOf(url);
    if (!origin) return null;
    const ctx = createContext({}, sourceId);
    ctx.base = origin;
    return ctx;
  }

  /**
   * The servers of one watch page, as the player lists them.
   * @param {{sourceId: string, url: string}} args  `url` is the watch page
   */
  async function listArabicServers(args) {
    const sourceId = String(args?.sourceId || "");
    const url = String(args?.url || "");
    if (!url) return { ok: false, error: "Missing url" };
    if (!providers.isEnabled(sourceId)) {
      return { ok: false, error: `${sourceId} is turned off` };
    }
    if (options.requirePageIssuer && args?.pageIssuer !== options.requirePageIssuer) return { ok: false, error: "Unknown watch page" };
    const ctx = pageContext(sourceId, url);
    if (!ctx) return { ok: false, error: "Invalid url" };

    try {
      if (sourceId === "mycima" || sourceId === "wecima") {
        const html = await ctx.http.getText(url, {
          jar: ctx.jar,
          headers: { Referer: `${ctx.base}/` },
        });
        return { ok: true, servers: watchServerList(html) };
      }

      if (sourceId === "faselhd") {
        const html = await faselGetText(ctx, freshPage(url));
        return { ok: true, servers: faselServerList(html, ctx.base) };
      }

      if (sourceId === "shahid4u") {
        const { servers } = await shahidWatchServers(ctx, url, { referer: `${ctx.base}/` });
        return {
          ok: true,
          servers: servers.map((server) => ({
            id: shahidServerId(server),
            label: server.name,
            url,
          })),
        };
      }

      // The other providers serve one stream (or one set of qualities) and
      // have no internal server list to switch between.
      return { ok: true, servers: [] };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 200) };
    }
  }

  /**
   * One server of a watch page → a playable stream.
   * @param {{sourceId: string, url: string, serverId?: string|null,
   *          serverUrl?: string|null}} args
   */
  async function resolveArabicServer(args) {
    const sourceId = String(args?.sourceId || "");
    const url = String(args?.url || "");
    const serverId = args?.serverId != null ? String(args.serverId) : null;
    if (!serverId) return { ok: false, error: "Missing server" };
    if (!url) return { ok: false, error: "Missing url" };
    if (!providers.isEnabled(sourceId)) {
      return { ok: false, error: `${sourceId} is turned off` };
    }
    if (options.requirePageIssuer && args?.pageIssuer !== options.requirePageIssuer) return { ok: false, error: "Unknown watch page" };
    const ctx = pageContext(sourceId, url);
    if (!ctx) return { ok: false, error: "Invalid url" };
    const dead = { ok: false, error: "This server has no playable stream" };

    try {
      if (sourceId === "mycima" || sourceId === "wecima") {
        const result = await resolveWatchPage(ctx, url, null, serverId);
      return result ? { ok: true, source: sourceId, ...result } : dead;
      }

      if (sourceId === "faselhd") {
        // The token of a cached page has already expired, so the page is read
        // again before the player URL is handed out.
        const html = await faselGetText(ctx, freshPage(url));
        const servers = faselServerList(html, ctx.base);
        const wanted = servers.find(server => server.id === serverId);
        if (!wanted) return dead;
        return {
          ok: true,
          source: sourceId,
          kind: "webview",
          url: wanted.url,
          servers,
          serverId: wanted.id,
          serverLabel: wanted.label,
          pageUrl: url,
          headers: {},
          followRedirects: true,
          matched: { title: null, url },
        };
      }

      if (sourceId === "shahid4u") {
        const { meta, servers } = await shahidWatchServers(ctx, url, { referer: `${ctx.base}/` });
        const wanted = servers.find(server => shahidServerId(server) === serverId);
        if (!wanted) return dead;
        const stream = await shahidServerStream(ctx, meta, wanted, url);
        if (!stream) return dead;
        const result = {
          ...stream,
          matched: { title: null, url },
          pageUrl: url,
          servers: servers.map((server) => ({
            id: shahidServerId(server),
            label: server.name,
            url,
          })),
          serverId: shahidServerId(wanted),
          serverLabel: wanted.name,
        };
        const verified = await verifyWithQualities(result, ctx);
        return verified ? { ok: true, source: sourceId, ...verified } : dead;
      }

      return { ok: false, error: `No servers for ${sourceId}` };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 200) };
    }
  }

  // ── Episode index (used by the disambiguation picker) ─────────────────────

  async function listArabicEpisodes(args) {
    const sourceId = String(args?.sourceId || "");
    const url = String(args?.url || "");
    if (!url) return { ok: false, error: "Missing url" };
    const ctx = createContext({}, sourceId);
    const get = (target, opts) => ctx.http.getText(target, { jar: ctx.jar, ...opts });

    try {
      if (sourceId === "cinemana") {
        const html = await get(url);
        const index = mods.parseCinemanaSeasons(html);
        return {
          ok: true,
          seasons: index.seasons.map((season) => ({
            number: season.number,
            label: season.label,
            episodes: (index.episodes[season.id] || []).map((e) => ({
              number: e.number,
              url: e.url,
            })),
          })),
        };
      }

      if (sourceId === "akwam") {
        const html = await get(url);
        const episodes = mods.parseAkwamEpisodes(html, ctx.base || url);
        return {
          ok: true,
          seasons: [
            {
              number: mods.parseSeasonLabel(url),
              label: null,
              episodes: episodes.map((e) => ({ number: e.number, url: e.url })),
            },
          ],
        };
      }

      if (sourceId === "alooytv") {
        const html = await get(url, { headers: { Referer: `${new URL(url).origin}/` } });
        const watch = mods.parseAlooyWatch(html);
        return {
          ok: true,
          seasons: watch.seasons.map((season) => ({
            number: season.number,
            label: season.label,
            episodes: season.episodes.map((e) => ({
              number: e.number,
              url: mods.absoluteUrl(url, e.url),
            })),
          })),
        };
      }

      if (sourceId === "wecima") {
        const origin = new URL(url).origin;
        const html = await get(url, { headers: { Referer: `${origin}/` } });
        const seasons = mods.parseWecimaSeasons(html, url).slice(0, 12);
        const config = mods.parseAjaxtConfig(html);
        const out = [];
        for (const season of seasons) {
          let episodes = season.active ? mods.parseWecimaEpisodes(html, url) : [];
          // `/season/<id>` answers 404 on a plain GET; the list is an AJAX call.
          if (!episodes.length && config && season.id) {
            const res = await ctx.http.postForm(
              `${config.ajaxBase}Single/Episodes.php`,
              { season: season.id, post_id: config.postId },
              {
                jar: ctx.jar,
                headers: {
                  Referer: `${origin}/`,
                  Origin: origin,
                  "X-Requested-With": "XMLHttpRequest",
                  Accept: "text/html, */*; q=0.01",
                },
              },
            );
            if (res.status >= 200 && res.status < 300) {
              episodes = mods.parseWecimaEpisodes(res.body, url);
            }
          }
          out.push({
            number: season.number,
            label: season.label,
            episodes: episodes.map((e) => ({ number: e.number, url: e.url })),
          });
        }
        return { ok: true, seasons: out };
      }

      if (sourceId === "faselhd") {
        const html = await get(url);
        // A hub links to its seasons; a single-season page renders its episodes.
        const seasons = mods.parseFaselSeasons(html, url).slice(0, 12);
        if (seasons.length) {
          const out = [];
          for (const season of seasons) {
            const seasonHtml = await get(season.url);
            const number = mods.parseFaselPageSeason(seasonHtml, season.url) ?? season.number;
            out.push({
              number,
              label: number == null ? season.label : `موسم ${number}`,
              episodes: mods
                .parseFaselDirectEpisodes(seasonHtml, season.url)
                .filter(e => e.season == null || e.season === number)
                .map((e) => ({ number: e.number, url: e.url })),
            });
          }
          return { ok: true, seasons: out };
        }
        const direct = mods.parseFaselDirectEpisodes(html, url);
        if (direct.length) {
          const bySeason = new Map();
          for (const episode of direct) {
            const key = episode.season ?? 1;
            if (!bySeason.has(key)) bySeason.set(key, []);
            bySeason.get(key).push({ number: episode.number, url: episode.url });
          }
          return {
            ok: true,
            seasons: [...bySeason.entries()].map(([number, episodes]) => ({
              number,
              label: null,
              episodes,
            })),
          };
        }
        return { ok: true, seasons: [] };
      }

      if (sourceId === "shahid4u") {
        const html = await get(url, { headers: { Referer: `${new URL(url).origin}/` } });
        const episodes = mods.parseShahidEpisodes(html, url);
        return {
          ok: true,
          seasons: [
            {
              number: mods.parseSeasonLabel(url),
              label: null,
              episodes: episodes.map((e) => ({ number: e.number, url: e.url })),
            },
          ],
        };
      }

      return { ok: false, error: `Episode listing not supported for ${sourceId}` };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 200) };
    }
  }

  return {
    SOURCE_IDS,
    providers,
    resolveArabicSource,
    listArabicEpisodes,
    listArabicServers,
    resolveArabicServer,
    // exported for tests
    searchAll,
    withBase,
    select,
    toPickerList,
    pickNextAlternate,
    matchesEpisode,
    pickSeason,
    verifyStream,
    verifyWithQualities,
    createContext,
    cinemanaProxy,
    akwamIndexCandidates,
  };
}

let defaultLayer = createLayer();
const SOURCE_IDS = defaultLayer.SOURCE_IDS;

// ── IPC ──────────────────────────────────────────────────────────────────────

/**
 * Where the downloaded provider list is kept.
 * The TV build runs this module inside a WebView whose filesystem is
 * memory-only, so durable state goes to localStorage there and to a file in
 * userData on the desktop.
 */
function createProviderStore(dir) {
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    const prefix = "streambert.arabicProviders.";
    return {
      get: (key) => {
        try {
          return localStorage.getItem(prefix + key);
        } catch {
          return null;
        }
      },
      set: (key, value) => {
        try {
          if (value == null) localStorage.removeItem(prefix + key);
          else localStorage.setItem(prefix + key, value);
        } catch {
          // a full or blocked storage must not break playback
        }
      },
    };
  }
  const cache = createCache({ dir, namespace: "arabic-providers" });
  return {
    get: (key) => cache.get(key)?.value ?? null,
    set: (key, value) => cache.set(key, value),
  };
}

const asString = (value, max = 300) =>
  typeof value === "string" ? value.slice(0, max) : "";
const asPosInt = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.floor(n) : fallback;
};

function register() {
  let ipcMain = null;
  let app = null;
  try {
    ({ ipcMain, app } = require("electron"));
  } catch {
    return;
  }
  if (!ipcMain?.handle) return;

  // The Akwam index and the last-known-good origins outlive a run.
  let dir = null;
  try {
    dir = app?.getPath ? app.getPath("userData") : null;
  } catch {
    dir = null;
  }
  const origins = createCache({ dir, namespace: "arabic-domains" });
  const pages = new WeakMap();
  const issuer = Object.freeze({});
  const pageKey = args => `${args.sourceId}|${args.url}`;
  const layer = createLayer({
    cache: createCache({ dir, namespace: "arabic-index" }),
    domainStore: {
      get: key => origins.get(key)?.value ?? null,
      set: (key, value) => origins.set(key, value),
    },
    providers: createProviderRegistry({
      store: createProviderStore(dir),
      request: defaultHttp.request,
      log,
    }),
    requirePageIssuer: issuer,
  });
  defaultLayer = layer;
  const publicResult = result => {
    if (result.error) return { ...result, error: redact(result.error) };
    if (!result.servers || result.kind === "webview") return result;
    return { ...result, servers: result.servers.map(({ id, label }) => ({ id, label })) };
  };

  ipcMain.handle("resolve-arabic-source", async (event, args = {}) => {
    const report = (stage) => {
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send("arabic-progress", { stage, sourceId: args.sourceId });
        }
      } catch {
        // renderer went away
      }
    };
    const result = await layer.resolveArabicSource(
      {
        sourceId: asString(args.sourceId, 40),
        type: args.type === "tv" ? "tv" : "movie",
        title: asString(args.title),
        originalTitle: asString(args.originalTitle),
        altTitles: Array.isArray(args.altTitles)
          ? args.altTitles.slice(0, 8).map((value) => asString(value, 160)).filter(Boolean)
          : [],
        year: asString(args.year, 10) || null,
        season: asPosInt(args.season, 1),
        episode: asPosInt(args.episode, 1),
        candidate:
          args.candidate && typeof args.candidate === "object"
            ? {
                url: asString(args.candidate.url, 2048),
                title: asString(args.candidate.title, 300),
                id: asString(args.candidate.id, 40) || null,
                kind: asString(args.candidate.kind, 20) || null,
                season: asPosInt(args.candidate.season, null),
              }
            : null,
      },
      { report, pageIssuer: issuer },
    );
    if (result.ok && result.pageUrl && result.servers?.length) {
      const known = pages.get(event.sender) || new Map();
      known.set(pageKey({ sourceId: result.source, url: result.pageUrl }), issuer);
      if (known.size > 32) known.delete(known.keys().next().value);
      pages.set(event.sender, known);
    }
    return publicResult(result);
  });

  ipcMain.handle("list-arabic-episodes", async (_event, args = {}) =>
    layer.listArabicEpisodes({
      sourceId: asString(args.sourceId, 40),
      url: asString(args.url, 2048),
    }),
  );

  const forPage = resolve => async (event, args = {}) => {
    const input = { sourceId: asString(args?.sourceId, 40), url: asString(args?.url, 4096), serverId: asString(args?.serverId, 120) };
    if (pages.get(event.sender)?.get(pageKey(input)) !== issuer) return { ok: false, error: "Unknown watch page" };
    const result = await resolve({ ...input, pageIssuer: issuer });
    if (result.ok && result.pageUrl) {
      const known = pages.get(event.sender);
      known.delete(pageKey(input));
      known.set(pageKey(input), issuer);
    }
    return publicResult(result);
  };
  ipcMain.handle("list-arabic-servers", forPage(layer.listArabicServers));
  ipcMain.handle("resolve-arabic-server", forPage(layer.resolveArabicServer));
  ipcMain.handle("verify-fasel-media", async (event, args) => {
    const url = asString(args?.url, 8192);
    const pageUrl = asString(args?.pageUrl, 4096);
    if (pages.get(event.sender)?.get(`faselhd|${pageUrl}`) !== issuer || !/^https:\/\//i.test(url)) return false;
    const kind = /\.m3u8(?:[?#]|$)/i.test(url) ? "m3u8" : "mp4";
    return layer.verifyStream({ kind, url }, layer.createContext({}, "faselhd"));
  });

  ipcMain.handle("get-arabic-providers", async () => layer.providers.status());

  ipcMain.handle("refresh-arabic-providers", async (_event, args) =>
    layer.providers.refresh({ force: args?.force === true }),
  );
}

module.exports = {
  register,
  resolveArabicSource: (args, context) => defaultLayer.resolveArabicSource(args, context),
  listArabicEpisodes: (args) => defaultLayer.listArabicEpisodes(args),
  listArabicServers: (args) => defaultLayer.listArabicServers(args),
  resolveArabicServer: (args) => defaultLayer.resolveArabicServer(args),
  createLayer,
  SOURCE_IDS,
  DOMAINS: SEEDS,
};
