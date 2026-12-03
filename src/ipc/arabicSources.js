// ── Title-resolved (Arabic / general) source resolvers ───────────────────────
// Every provider here is searched by *title* (no TMDB/IMDb id exists on these
// sites), the best match is scored, seasons/episodes are mapped from the
// provider's own labels, and a direct stream is extracted in the main process.
// Verified endpoint shapes: docs/ARABIC_SOURCES_REPORT.md.
//
// No YouTube anywhere. Ambiguous matches are never guessed: the resolver
// returns `needsPicker` with candidates and the renderer asks the user.

const {
  USER_AGENT,
  createCookieJar,
  getJson,
  getText,
  postForm,
  postJson,
  request,
} = require("./arabicHttp");

// Pure helpers are CommonJS and live next to this file: everything the main
// process loads at runtime must stay inside the packaged roots (src/ipc/**),
// and an asar cannot resolve ESM imports from src/utils.
const _mods = {
  ...require("./arabicTitle.js"),
  ...require("./arabicMatch.js"),
  ...require("./arabicParsers.js"),
  ...require("./arabicHtml.js"),
};

function loadModules() {
  return _mods;
}

// ── Domains (they rotate; the first reachable one wins) ──────────────────────

const DEBUG = !!process.env.ARABIC_DEBUG;
const log = (...args) => {
  if (DEBUG) console.error("[arabic]", ...args);
};

const DOMAINS = {
  cinemana: [
    "https://cinamana.online",
    "https://cinamana.cc",
    "https://cinemana.cc",
    "https://cinemana.vip",
  ],
  akwam: ["https://akwam.ss", "https://akwam.us"],
  alooytv: ["https://bt.alooy-tv.xyz"],
  wecima: ["https://wecima.sbs"],
  mycima: ["https://mycima.house", "https://mycima.living", "https://mycima.tours"],
  faselhd: [
    "https://web12318x.faselhdx.life",
    "https://faselhd.pro",
    "https://faselhd.club",
  ],
  lodynet: ["https://lodynet.watch"],
  shahid4u: ["https://shahied-4u.net", "https://shahed4u.im"],
};

const DEAD_TTL = 10 * 60 * 1000;
const _liveBase = new Map(); // sourceId -> base
const _deadBase = new Map(); // `${sourceId}|${base}` -> until

const isDead = (sourceId, base) => {
  const until = _deadBase.get(`${sourceId}|${base}`);
  return until != null && Date.now() < until;
};

/**
 * Run `fn(base)` against each candidate domain until one works.
 * `null` (no stream / no match) is a valid result and stops the loop: only
 * thrown errors mark a domain as unreachable.
 */
async function withBase(sourceId, fn) {
  const list = DOMAINS[sourceId] || [];
  const cached = _liveBase.get(sourceId);
  const order = cached ? [cached, ...list.filter((b) => b !== cached)] : list;
  let lastError = null;
  for (const base of order) {
    if (isDead(sourceId, base)) continue;
    try {
      const result = await fn(base);
      _liveBase.set(sourceId, base);
      return result;
    } catch (error) {
      lastError = error;
      log(`${sourceId}: ${base} failed → ${error?.message || error}`);
      _deadBase.set(`${sourceId}|${base}`, Date.now() + DEAD_TTL);
    }
  }
  if (lastError) throw lastError;
  return null;
}

// `downet.net` serves an invalid certificate and `dl365s.com` an incomplete
// chain, so those CDNs must be requested over plain http.
const HTTP_ONLY_HOSTS = /(?:^|\.)(?:downet\.net|dl365s\.com)$/i;

function normalizeStreamUrl(url) {
  try {
    const parsed = new URL(url);
    if (HTTP_ONLY_HOSTS.test(parsed.hostname)) parsed.protocol = "http:";
    return parsed.href;
  } catch {
    return url;
  }
}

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

// ── Shared selection helpers ─────────────────────────────────────────────────

function createContext() {
  return { jar: createCookieJar(), report: () => {} };
}

// Navigation links that show up in provider search fragments
const JUNK_TITLES =
  /^(عرض|عرض جميع|عرض الكل|show all|all results|more|next|previous|التالي|السابق|تحميل|مشاهدة|watch|download)$/i;

function toPickerList(ranked, mods, { limit = 8, minScore = 0 } = {}) {
  const seen = new Set();
  const out = [];
  for (const entry of ranked || []) {
    const candidate = entry.candidate || {};
    const key = candidate.url || candidate.id || candidate.title;
    if (!key || seen.has(key)) continue;
    if (JUNK_TITLES.test(String(candidate.title ?? "").trim())) continue;
    if (typeof entry.score === "number" && entry.score < minScore) continue;
    seen.add(key);
    const parts = entry.parts || mods.parseTitleParts(candidate.title ?? "");
    out.push({
      id: candidate.id ?? null,
      title: candidate.title ?? "",
      url: candidate.url ?? null,
      image: candidate.image ?? candidate.poster ?? null,
      year: parts?.year ?? null,
      kind: parts?.isMovie === true ? "movie" : parts?.isMovie === false ? "tv" : null,
      score: Number((entry.score ?? 0).toFixed(3)),
    });
    if (out.length >= limit) break;
  }
  return out;
}

function select(candidates, queries, opts, mods, ctx) {
  // Providers occasionally emit placeholder rows ("url": "null"); those can
  // never be opened, so they must not reach the matcher or the picker.
  const pool = (candidates || []).filter(
    (candidate) =>
      !candidate?.url || /^https?:\/\//i.test(String(candidate.url)),
  );
  const result = mods.pickBestCandidate(pool, queries, opts);
  let picked = result.best;
  // Only a title the *user* chose in the disambiguation picker bypasses
  // scoring. Internal retries must keep clearing the threshold, otherwise a
  // dead stream would silently fall back to an unrelated title.
  if (!picked && ctx?.userPicked) {
    picked = candidates.find((candidate) => candidate.url === ctx.userPicked) || null;
  }
  log(
    `match: ${candidates.length} candidates → ${
      picked ? `picked "${picked.title}"` : result.reason
    }`,
  );
  if (ctx) {
    ctx.pickedUrl = picked?.url ?? null;
    ctx.alternates = toPickerList(result.ranked, mods, {
      limit: 6,
      minScore: mods.MATCH_THRESHOLD,
    }).filter((candidate) => candidate.url && candidate.url !== ctx.pickedUrl);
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
function pickNextAlternate(alternates, tried, args, mods) {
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
function matchesEpisode(entry, season, episode, mods) {
  const parts = mods.parseTitleParts(entry?.title ?? "", entry?.url ?? null);
  if (parts.episode == null || Number(parts.episode) !== Number(episode)) return false;
  if (parts.season != null && Number(parts.season) !== Number(season)) return false;
  return true;
}

async function searchAll(queries, search) {
  for (const query of queries) {
    const hits = await search(query);
    log(`search "${query}" → ${hits ? hits.length : 0} hits`);
    if (hits && hits.length) return hits;
  }
  return [];
}

// ── Vinovo (shared by Shahid4u and Lodynet) ──────────────────────────────────

async function resolveVinovo(embedUrl, ctx, mods) {
  const code = mods.parseVinovoCode(embedUrl);
  if (!code) return null;

  let origin;
  try {
    origin = new URL(embedUrl).origin;
  } catch {
    return null;
  }

  const embedRes = await request(`${origin}/e/${code}`, {
    jar: ctx.jar,
    headers: { Referer: `${origin}/` },
  });
  if (embedRes.status < 200 || embedRes.status >= 300) return null;
  const embed = mods.parseVinovoEmbed(embedRes.body);
  if (!embed.token || !embed.dataBase) return null;

  // The site may redirect to another domain: the API must be called on the
  // origin the embed page actually served, with its cookies.
  const finalOrigin = new URL(embedRes.url).origin;
  const apiRes = await request(`${finalOrigin}/api/file/url/${code}`, {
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
    headers: { "User-Agent": USER_AGENT },
    followRedirects: true,
  };
}

// ── Cinemana ─────────────────────────────────────────────────────────────────

async function cinemanaFindEpisode(base, entry, ctx, mods, season, episode) {
  const entryId = idFromCinemanaUrl(entry.url);
  if (!entryId) return null;

  const html = await getText(`${base}/watch=${entryId}/`, { jar: ctx.jar });
  const index = mods.parseCinemanaSeasons(html);
  const seasonEntry = index.seasons.find((s) => s.number === season);
  if (seasonEntry) {
    const episodes = index.episodes[seasonEntry.id] || [];
    const hit = episodes.find((e) => e.number === episode);
    if (hit) return hit.id;

    const more = index.loadMore.find((m) => m.seasonId === seasonEntry.id);
    if (more) {
      let page = more.page;
      for (let i = 0; i < 6; i++) {
        const res = await postForm(
          `${base}/wp-admin/admin-ajax.php`,
          {
            action: "load_more_episodes",
            season_id: seasonEntry.id,
            page: String(page),
            current_post_id: more.current || entryId,
          },
          { jar: ctx.jar, headers: { Referer: `${base}/watch=${entryId}/` } },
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
  for (let page = 1; page <= 3; page++) {
    const res = await postForm(
      `${base}/wp-admin/admin-ajax.php`,
      { action: "typesense_search", q: baseTitle || entry.title, page: String(page) },
      { jar: ctx.jar, headers: { Referer: `${base}/` } },
    );
    if (res.status < 200 || res.status >= 300) break;
    const hits = mods.parseCinemanaSearch(res.body);
    if (!hits.length) break;
    const match = hits.find((hit) => {
      const parts = mods.parseTitleParts(hit.title);
      return (
        parts.episode === episode &&
        (parts.season == null || parts.season === season)
      );
    });
    if (match) return idFromCinemanaUrl(match.url);
  }
  return null;
}

async function resolveCinemana(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("cinemana", async (base) => {
    const search = async (query) => {
      const res = await postForm(
        `${base}/wp-admin/admin-ajax.php`,
        { action: "typesense_search", q: query, page: "1" },
        {
          jar: ctx.jar,
          headers: { Referer: `${base}/`, "X-Requested-With": "XMLHttpRequest" },
        },
      );
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`cinemana search HTTP ${res.status}`);
      }
      return mods.parseCinemanaSearch(res.body);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);

    ctx.report("match");
    const selection = select(
      all,
      queries,
      { type, year: args.year, groupByBase: true },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    let entry = selection.picked;

    let postId = null;
    if (type === "tv") {
      const entryBase = mods.parseTitleParts(entry.title).base;
      const exact = all.find((candidate) => {
        const parts = mods.parseTitleParts(candidate.title);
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
        postId = await cinemanaFindEpisode(base, entry, ctx, mods, season, episode);
      }
    } else {
      postId = idFromCinemanaUrl(entry.url);
    }
    if (!postId) return null;

    ctx.report("stream");
    const serverRes = await postForm(
      `${base}/wp-content/themes/EEE/Inc/Ajax/Single/Server.php`,
      { post_id: postId },
      { jar: ctx.jar, headers: { Referer: `${base}/watch=${postId}/` } },
    );
    if (serverRes.status < 200 || serverRes.status >= 300) {
      throw new Error(`cinemana server HTTP ${serverRes.status}`);
    }
    let parsed = mods.parseCinemanaServer(serverRes.body);
    if (parsed.type === "acm") {
      const embedHtml = await getText(parsed.url, { jar: ctx.jar });
      parsed = mods.parseCinemanaServer(embedHtml);
    }
    if (parsed.type !== "stream") return null;

    return {
      kind: parsed.kind,
      url: normalizeStreamUrl(parsed.url),
      headers: {},
      followRedirects: true,
      matched: {
        title: entry.title,
        url: `${base}/watch=${postId}/`,
        id: postId,
      },
    };
  });
}

// ── Akwam ────────────────────────────────────────────────────────────────────

/**
 * Best stream plus every quality the page offers.
 * The JSON-LD contentUrl is authoritative; the extra MP4 links on the page feed
 * the player's quality menu.
 */
function akwamStream(html, mods) {
  const qualities = mods
    .parseAkwamQualities(html)
    .map((entry) => ({ label: entry.label, url: normalizeStreamUrl(entry.url) }));
  const contentUrl = mods.parseAkwamContentUrl(html);
  if (!contentUrl && !qualities.length) return null;
  const url = normalizeStreamUrl(contentUrl || qualities[0].url);
  const list = qualities.some((entry) => entry.url === url)
    ? qualities
    : [{ label: qualityLabel(url, 0), url }, ...qualities];
  return { url, qualities: list };
}

async function resolveAkwam(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("akwam", async (base) => {
    const search = async (query) => {
      const html = await getText(`${base}/search?q=${encodeURIComponent(query)}`, {
        jar: ctx.jar,
        headers: { Referer: `${base}/` },
      });
      return mods.parseAkwamSearch(html, base);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);
    const typed = all.filter((c) =>
      type === "movie" ? c.kind === "movie" : c.kind === "series",
    );
    const pool = typed.length ? typed : all;

    ctx.report("match");
    const selection = select(
      pool,
      queries,
      { type, year: args.year, groupByBase: true },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    let entry = selection.picked;

    if (type === "tv") {
      if (entry.season != null && entry.season !== season) {
        const entryBase = mods.parseTitleParts(entry.title).base;
        const alternative = pool.find(
          (candidate) =>
            candidate.season === season &&
            mods.parseTitleParts(candidate.title).base === entryBase,
        );
        if (!alternative) return null;
        entry = alternative;
      }

      ctx.report("episodes");
      const seriesHtml = await getText(entry.url, { jar: ctx.jar });
      const episodes = mods.parseAkwamEpisodes(seriesHtml, base);
      log(`akwam: series "${entry.title}" (season ${entry.season}) → ${episodes.length} episodes`);
      const wanted = episodes.find((e) => e.number === episode);
      if (!wanted) {
        log(`akwam: episode ${episode} not in [${episodes.map((e) => e.number).slice(0, 12).join(",")}]`);
        return null;
      }

      const episodeHtml = await getText(wanted.url, { jar: ctx.jar });
      const watchUrl = mods.parseAkwamWatchLink(episodeHtml, base);
      if (!watchUrl) {
        log("akwam: no /watch/ link on the episode page");
        return null;
      }

      ctx.report("stream");
      const watchHtml = await getText(watchUrl, { jar: ctx.jar });
      const stream = akwamStream(watchHtml, mods);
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
    const movieHtml = await getText(entry.url, { jar: ctx.jar });
    let stream = akwamStream(movieHtml, mods);
    if (!stream) {
      // Movie pages carry no stream: they only link to a watch page.
      const watchLinks = mods.parseAkwamWatchLinks(movieHtml, base);
      log(`akwam: movie page exposes ${watchLinks.length} watch links`);
      for (const link of watchLinks.slice(0, 3)) {
        try {
          stream = akwamStream(await getText(link, { jar: ctx.jar }), mods);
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

// ── AlooyTV ──────────────────────────────────────────────────────────────────

async function resolveAlooytv(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("alooytv", async (base) => {
    const headers = { Referer: `${base}/` };
    const search = async (query) => {
      const html = await getText(`${base}/?s=${encodeURIComponent(query)}`, {
        jar: ctx.jar,
        headers,
      });
      return mods.parseAlooySearch(html, base);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);

    ctx.report("match");
    const selection = select(
      all,
      queries,
      { type, year: args.year, groupByBase: true },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    const entry = selection.picked;

    ctx.report("episodes");
    let pageUrl = entry.url;
    let watch = mods.parseAlooyWatch(
      await getText(pageUrl, { jar: ctx.jar, headers }),
    );

    log(
      `alooytv: "${entry.title}" → ${watch.sources.length} sources, seasons [${watch.seasons
        .map((s) => `${s.number}:${s.episodes.length}`)
        .join(", ")}]`,
    );
    if (type === "tv") {
      const block =
        watch.seasons.find((s) => s.number === season) ||
        (watch.seasons.length === 1 ? watch.seasons[0] : null);
      if (!block) {
        log(`alooytv: season ${season} not found`);
        return null;
      }
      const wanted = block.episodes.find((e) => e.number === episode);
      if (!wanted) {
        log(`alooytv: episode ${episode} not found`);
        return null;
      }
      pageUrl = mods.absoluteUrl(base, wanted.url);
      watch = mods.parseAlooyWatch(await getText(pageUrl, { jar: ctx.jar, headers }));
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
      matched: { title: entry.title, url: pageUrl },
    };
  });
}

// ── Wecima ───────────────────────────────────────────────────────────────────

async function resolveWecima(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("wecima", async (base) => {
    const search = async (query) => {
      const json = await getJson(
        `${base}/ajax/search-api.php?q=${encodeURIComponent(query)}`,
        {
          jar: ctx.jar,
          headers: { Referer: `${base}/`, "X-Requested-With": "XMLHttpRequest" },
        },
      );
      return mods.parseWecimaSearch(json);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);

    ctx.report("match");
    const selection = select(
      all,
      queries,
      { type, year: args.year, groupByBase: true },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    const entry = selection.picked;

    let pageUrl = entry.url;
    if (type === "tv" || /\/serie\//i.test(entry.url)) {
      ctx.report("episodes");
      const serieHtml = await getText(entry.url, { jar: ctx.jar });
      const seasons = mods.parseWecimaSeasons(serieHtml, base);
      const seasonLink =
        seasons.find((s) => s.number === season) ||
        (seasons.length === 1 ? seasons[0] : null);
      if (!seasonLink) return null;
      const seasonHtml = await getText(seasonLink.url, { jar: ctx.jar });
      const episodes = mods.parseWecimaEpisodes(seasonHtml, base);
      const wanted = episodes.find((e) => e.number === episode);
      if (!wanted) return null;
      pageUrl = wanted.url;
    }

    ctx.report("stream");
    const pageHtml = await getText(pageUrl, { jar: ctx.jar });
    const servers = mods.parseWecimaServers(pageHtml);
    // Labels are shuffled on purpose; only okstream is extractable without JS.
    const okstream = servers.find((s) => s.url && /okstream\.online/i.test(s.url));
    if (!okstream) return null;

    // okstream refuses any Referer ("Video embed restricted for this domain").
    const embedHtml = await getText(okstream.url, { jar: ctx.jar });
    const stream = mods.parseOkstreamEmbed(embedHtml);
    if (!stream) return null;

    return {
      kind: "m3u8",
      url: stream.url,
      headers: {},
      followRedirects: true,
      subtitles: stream.tracks?.length ? stream.tracks : undefined,
      matched: { title: entry.title, url: pageUrl },
    };
  });
}

// ── Mycima ───────────────────────────────────────────────────────────────────

async function resolveMycima(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("mycima", async (base) => {
    ctx.report("search");
    const home = await getText(`${base}/`, { jar: ctx.jar });
    const endpoint = mods.parseMycimaEndpoint(home);
    if (!endpoint) throw new Error("mycima search endpoint not found");

    const search = async (query) => {
      const res = await postForm(
        endpoint,
        { search: query },
        {
          jar: ctx.jar,
          headers: { Referer: `${base}/`, "X-Requested-With": "XMLHttpRequest" },
        },
      );
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`mycima search HTTP ${res.status}`);
      }
      if (/mycima-live-search-empty/.test(res.body)) return [];
      return mods.parseMycimaSearch(res.body, base);
    };

    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);

    ctx.report("match");
    const selection = select(
      all,
      queries,
      { type, year: args.year, season: type === "tv" ? season : null, episode: type === "tv" ? episode : null, groupByBase: type === "tv" },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    let entry = selection.picked;

    if (type === "tv") {
      // Mycima only exposes per-episode pages, so the episode must be exact.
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
      if (!matchesEpisode(entry, season, episode, mods)) {
        log(`mycima: "${entry.title}" is not S${season}E${episode}`);
        return null;
      }
    }

    ctx.report("stream");
    const watchHtml = await getText(entry.url, { jar: ctx.jar });
    const playerUrl = mods.parseMycimaWatch(watchHtml);
    if (!playerUrl) return null;
    const playerHtml = await getText(playerUrl, {
      jar: ctx.jar,
      headers: { Referer: entry.url },
    });
    const videoUrl = mods.parseMycimaPlayer(playerHtml);
    if (!videoUrl) return null;

    return {
      kind: /\.m3u8(\?|$)/i.test(videoUrl) ? "m3u8" : "mp4",
      url: videoUrl,
      headers: {},
      followRedirects: true,
      matched: { title: entry.title, url: entry.url },
    };
  });
}

// ── FaselHD ──────────────────────────────────────────────────────────────────
// The m3u8 lives inside a JW Player config that the player page builds at
// runtime (obfuscated, `preload: "none"`), so no HTTP-only extraction exists.
// The resolver returns the player URL and the renderer reads the config from
// the real webview, then plays the stream in the app's own player.

async function resolveFaselhd(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("faselhd", async (base) => {
    const search = async (query) => {
      const res = await postForm(
        `${base}/wp-admin/admin-ajax.php`,
        { action: "dtc_live", trsearch: query },
        {
          jar: ctx.jar,
          headers: { Referer: `${base}/`, "X-Requested-With": "XMLHttpRequest" },
        },
      );
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`faselhd search HTTP ${res.status}`);
      }
      return mods.parseFaselSearch(res.body, base);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
    if (!candidates.length) return null;
    const all = mods.dedupeCandidates(candidates);

    ctx.report("match");
    const selection = select(
      all,
      queries,
      { type, year: args.year, groupByBase: true },
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    const entry = selection.picked;

    let pageUrl = entry.url;
    if (type === "tv") {
      ctx.report("episodes");
      const entryBase = mods.parseTitleParts(entry.title).base;
      const seasonsEntry =
        entry.kind === "seasons"
          ? entry
          : all.find(
              (candidate) =>
                candidate.kind === "seasons" &&
                mods.parseTitleParts(candidate.title).base === entryBase,
            );
      if (!seasonsEntry) return null;

      const seasonsHtml = await getText(seasonsEntry.url, { jar: ctx.jar });
      const seasons = mods.parseFaselSeasons(seasonsHtml, base);
      const seasonLink =
        seasons.find((s) => s.number === season) ||
        (seasons.length === 1 ? seasons[0] : null);
      if (!seasonLink) return null;

      const seasonHtml = await getText(seasonLink.url, { jar: ctx.jar });
      const episodes = mods.parseFaselEpisodes(seasonHtml, base);
      const wanted = episodes.find((e) => e.number === episode);
      if (!wanted) return null;
      pageUrl = wanted.url;
    }

    ctx.report("stream");
    const pageHtml = await getText(pageUrl, { jar: ctx.jar });
    const players = mods.parseFaselPlayerUrls(pageHtml, base);
    if (!players.length) return null;

    return {
      kind: "webview",
      url: players[0],
      headers: {},
      followRedirects: true,
      matched: { title: entry.title, url: pageUrl },
    };
  });
}

// ── Lodynet ──────────────────────────────────────────────────────────────────

async function resolveLodynet(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("lodynet", async (base) => {
    const search = async (query) => {
      const json = await getJson(
        `${base}/wp-content/themes/Lodynet2020/Api/RequestSearch.php?value=${encodeURIComponent(query)}`,
        {
          jar: ctx.jar,
          headers: { Referer: `${base}/`, "X-Requested-With": "XMLHttpRequest" },
        },
      );
      return mods.parseLodynetSearch(json, base);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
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
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    const entry = selection.picked;
    if (type === "tv" && !matchesEpisode(entry, season, episode, mods)) {
      log(`lodynet: "${entry.title}" is not S${season}E${episode}`);
      return null;
    }

    ctx.report("stream");
    const pageHtml = await getText(entry.url, { jar: ctx.jar });
    const servers = mods.parseLodynetServers(pageHtml);
    const vinovo = servers.find((s) => s.url && /vinovo\./i.test(s.url));
    if (!vinovo) return null;

    const stream = await resolveVinovo(vinovo.url, ctx, mods);
    if (!stream) return null;
    return { ...stream, matched: { title: entry.title, url: entry.url } };
  });
}

// ── Shahid4u ─────────────────────────────────────────────────────────────────

async function resolveShahid4u(args, ctx, mods) {
  const { type, queries } = args;
  const season = Number(args.season ?? 1);
  const episode = Number(args.episode ?? 1);

  return withBase("shahid4u", async (base) => {
    const search = async (query) => {
      const html = await getText(`${base}/search?s=${encodeURIComponent(query)}`, {
        jar: ctx.jar,
        headers: { Referer: `${base}/` },
      });
      return mods.parseShahidSearch(html, base);
    };

    ctx.report("search");
    const candidates = args.candidate?.url
      ? [args.candidate]
      : await searchAll(queries, search);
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
      mods,
      ctx,
    );
    if (selection.ambiguous) {
      return { needsPicker: true, candidates: toPickerList(selection.ranked, mods) };
    }
    if (!selection.picked) return null;
    const entry = selection.picked;
    if (type === "tv" && !matchesEpisode(entry, season, episode, mods)) {
      log(`shahid4u: "${entry.title}" is not S${season}E${episode}`);
      return null;
    }

    ctx.report("episodes");
    const pageHtml = await getText(entry.url, {
      jar: ctx.jar,
      headers: { Referer: `${base}/` },
    });
    const watchUrl = /\/watch\//.test(entry.url)
      ? entry.url
      : mods.parseShahidWatchLink(pageHtml, base);
    log(`shahid4u: entry ${entry.url} → watch ${watchUrl}`);
    if (!watchUrl) return null;

    const watchHtml = await getText(watchUrl, {
      jar: ctx.jar,
      headers: { Referer: entry.url },
    });
    const meta = mods.parseShahidWatchMeta(watchHtml);
    log(
      `shahid4u: meta key=${!!meta.key} csrf=${!!meta.csrf} resolve=${meta.resolveUrl} servers=[${meta.servers
        .map((s) => s.name)
        .join(",")}] honey=${meta.honeyTokens.length}`,
    );
    if (!meta.key || !meta.csrf || !meta.resolveUrl) return null;

    // A `data-honeytoken` token is a trap: using it kills the session.
    const honey = new Set(meta.honeyTokens);
    const server = meta.servers.find(
      (s) => s.name === "vinovo" && s.resolve_token && !honey.has(s.resolve_token),
    );
    if (!server) return null;

    ctx.report("stream");
    const resolveRes = await postJson(
      meta.resolveUrl,
      { key: meta.key, token: server.resolve_token, human_signal: null },
      {
        jar: ctx.jar,
        headers: {
          "X-CSRF-TOKEN": meta.csrf,
          "X-Requested-With": "XMLHttpRequest",
          "X-FP-Event-ID": String(Date.now()),
          Origin: base,
          Referer: watchUrl,
        },
      },
    );
    let payload = null;
    try {
      payload = JSON.parse(resolveRes.body);
    } catch {
      return null;
    }
    if (!payload?.ok || !payload.url) return null;

    const wrapperHtml = await getText(`${base}${payload.url}`, {
      jar: ctx.jar,
      headers: { Referer: watchUrl },
    });
    const embedUrl = mods.parseShahidWrapper(wrapperHtml);
    if (!embedUrl) return null;

    const stream = await resolveVinovo(embedUrl, ctx, mods);
    if (!stream) return null;
    return { ...stream, matched: { title: entry.title, url: watchUrl } };
  });
}

// ── Registry ─────────────────────────────────────────────────────────────────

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
 * IP (the Cinemana legacy `scdns.io` URLs carry a fixed IP in the path), and a
 * dead stream must fail over instead of leaving a broken player on screen.
 */
async function verifyStream(result, ctx) {
  const headers = result.headers || {};
  const followRedirects = result.followRedirects !== false;
  try {
    if (result.kind === "mp4") {
      // HEAD first: cheap, no body. Some CDNs reject HEAD, so fall back to a
      // ranged GET; a CDN that ignores Range and streams the whole file is
      // still a live stream.
      try {
        const head = await request(result.url, {
          jar: ctx.jar,
          headers,
          method: "HEAD",
          followRedirects,
          maxBytes: 4096,
        });
        if (head.status === 200 || head.status === 206) return true;
        if (head.status !== 403 && head.status !== 405 && head.status !== 501) {
          return false;
        }
      } catch {
        // fall through to the ranged GET
      }
      try {
        const res = await request(result.url, {
          jar: ctx.jar,
          headers: { ...headers, Range: "bytes=0-1" },
          followRedirects,
          maxBytes: 65536,
        });
        return res.status === 200 || res.status === 206;
      } catch (error) {
        return /too large/i.test(String(error?.message || ""));
      }
    }

    if (result.kind === "m3u8") {
      const master = await request(result.url, {
        jar: ctx.jar,
        headers,
        maxBytes: 1000000,
      });
      if (master.status < 200 || master.status >= 300) return false;
      const text = master.body;
      if (!text.trimStart().startsWith("#EXTM3U")) return false;
      const firstVariant = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith("#"));
      // a media playlist has no variants and is playable as-is
      if (!firstVariant) return true;
      const variantUrl = new URL(firstVariant, master.url).href;
      try {
        const variant = await request(variantUrl, {
          jar: ctx.jar,
          headers,
          maxBytes: 1000000,
        });
        return variant.status >= 200 && variant.status < 300;
      } catch (error) {
        // A long media playlist can exceed the read cap; that still means the
        // origin is serving it.
        return /too large/i.test(String(error?.message || ""));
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
 *          year?: number|string|null, season?: number|null, episode?: number|null,
 *          candidate?: {url: string, title?: string}}} args
 * @param {{jar?: Map, report?: (stage: string) => void}} [context]
 */
async function resolveArabicSource(args, context = {}) {
  const mods = loadModules();
  const sourceId = String(args?.sourceId || "");
  const resolver = SOURCES[sourceId];
  if (!resolver) return { ok: false, error: `Unknown source: ${sourceId}` };

  const queries = mods.buildQueryTitles({
    title: args?.title,
    originalTitle: args?.originalTitle,
    year: args?.year,
  });
  if (!queries.length && !args?.candidate?.url) {
    return { ok: false, error: "Missing title" };
  }

  const ctx = {
    jar: context.jar || createCookieJar(),
    report: context.report || (() => {}),
    userPicked: args?.candidate?.url || null,
    alternates: [],
  };

  try {
    let result = await resolver({ ...args, queries }, ctx, mods);
    const tried = new Set();
    let attempt = 0;

    for (;;) {
      if (result?.needsPicker) {
        return {
          ok: false,
          needsPicker: true,
          candidates: result.candidates || [],
        };
      }
      const verified = result ? await verifyWithQualities(result, ctx) : null;
      if (verified) {
        return { ok: true, source: sourceId, ...verified };
      }

      // Dead stream (expired / IP-bound token, broken post) or no usable entry:
      // try the next best title this provider offered, never an unrelated one.
      const next = pickNextAlternate(ctx.alternates, tried, args, mods);
      if (!next || attempt >= 3) break;
      tried.add(next.url);
      attempt += 1;
      ctx.userPicked = null;
      log(`${sourceId}: retrying with "${next.title}" (score ${next.score})`);
      result = await resolver({ ...args, queries, candidate: next }, ctx, mods);
    }

    return { ok: false, error: "No playable stream found" };
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 200) };
  }
}

// ── Episode index (used by the disambiguation picker) ───────────────────────

async function listArabicEpisodes(args) {
  const mods = loadModules();
  const sourceId = String(args?.sourceId || "");
  const url = String(args?.url || "");
  if (!url) return { ok: false, error: "Missing url" };
  const jar = createCookieJar();

  try {
    if (sourceId === "cinemana") {
      const html = await getText(url, { jar });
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
      const html = await getText(url, { jar });
      const episodes = mods.parseAkwamEpisodes(html);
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
      const html = await getText(url, { jar, headers: { Referer: `${new URL(url).origin}/` } });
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
      const html = await getText(url, { jar });
      const seasons = mods.parseWecimaSeasons(html).slice(0, 12);
      const out = [];
      for (const season of seasons) {
        const seasonHtml = await getText(season.url, { jar });
        out.push({
          number: season.number,
          label: season.label,
          episodes: mods
            .parseWecimaEpisodes(seasonHtml)
            .map((e) => ({ number: e.number, url: e.url })),
        });
      }
      return { ok: true, seasons: out };
    }

    if (sourceId === "faselhd") {
      const html = await getText(url, { jar });
      const seasons = mods.parseFaselSeasons(html).slice(0, 12);
      const out = [];
      for (const season of seasons) {
        const seasonHtml = await getText(season.url, { jar });
        out.push({
          number: season.number,
          label: season.label,
          episodes: mods
            .parseFaselEpisodes(seasonHtml)
            .map((e) => ({ number: e.number, url: e.url })),
        });
      }
      return { ok: true, seasons: out };
    }

    return { ok: false, error: `Episode listing not supported for ${sourceId}` };
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 200) };
  }
}

// ── IPC ──────────────────────────────────────────────────────────────────────

const asString = (value, max = 300) =>
  typeof value === "string" ? value.slice(0, max) : "";
const asPosInt = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.floor(n) : fallback;
};

function register() {
  let ipcMain = null;
  try {
    ({ ipcMain } = require("electron"));
  } catch {
    return;
  }
  if (!ipcMain?.handle) return;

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
    return resolveArabicSource(
      {
        sourceId: asString(args.sourceId, 40),
        type: args.type === "tv" ? "tv" : "movie",
        title: asString(args.title),
        originalTitle: asString(args.originalTitle),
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
              }
            : null,
      },
      { report },
    );
  });

  ipcMain.handle("list-arabic-episodes", async (_event, args = {}) =>
    listArabicEpisodes({
      sourceId: asString(args.sourceId, 40),
      url: asString(args.url, 2048),
    }),
  );
}

module.exports = {
  register,
  resolveArabicSource,
  listArabicEpisodes,
  SOURCE_IDS,
  DOMAINS,
};
