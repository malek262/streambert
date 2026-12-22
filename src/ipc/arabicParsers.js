// ── Provider parsers (title-resolved source tier) ────────────────────────────
// Pure functions over fetched HTML/JSON. No network, no Electron: every parser
// is exercised with fixtures in test/arabic-parsers.test.mjs.
//
// Shapes were verified live against each site (see docs/ARABIC_SOURCES_REPORT.md).

const {
  cleanText,
  decodeEntities,
  decodeMaybeBase64,
  looksLikeUrl,
  parseEpisodeNumber,
  parseSeasonLabel,
  slugToText,
} = require("./arabicTitle.js");
const {
  absoluteUrl,
  anchorTitle,
  attr,
  collectAnchors,
  extractJsonLd,
  findJsonLdValue,
  findUrl,
  metaContent,
  safeJsonParse,
} = require("./arabicHtml.js");

const isStreamUrl = (url) => /\.(m3u8|mp4|mkv|webm)(\?|$)/i.test(url || "");

const streamResult = (url) => ({
  type: "stream",
  url,
  kind: /\.m3u8(\?|$)/i.test(url) ? "m3u8" : "mp4",
});

// ── Cinemana (cinamana.online) ───────────────────────────────────────────────

/** Typesense search payload → [{ id, title, url, image }] */
function parseCinemanaSearch(body, base = null) {
  const json = safeJsonParse(body);
  const hits = json?.hits;
  if (!Array.isArray(hits)) return [];
  return hits
    .map((hit) => {
      const doc = hit?.document || {};
      const id = doc.id != null ? String(doc.id) : null;
      return {
        id,
        title: cleanText(doc.title),
        // Every post lives at /watch=<id>/; build it when the index omits it.
        url: doc.url || (base && id ? `${base}/watch=${id}/` : null),
        image: doc.image || null,
      };
    })
    .filter((item) => item.id && item.title);
}

/** Typesense search payload → how many hits the index holds for the query. */
function parseCinemanaFound(body) {
  const json = safeJsonParse(body);
  return Number.isFinite(Number(json?.found)) ? Number(json.found) : null;
}

/**
 * Server.php player HTML → stream / embed descriptor.
 * Handles every shape the endpoint returns:
 *   1. const masterUrl = "<mp4|m3u8>"
 *   2. const u='<m3u8>'            (Nimble HLS on fvideo6d.ddns.me)
 *   3. <iframe src="…/acm.php?url=…">  (server-side embed proxy)
 *   4. <iframe src="third-party embed">
 *   5. legacy PHP dump with [file] => <url>
 *   6. RE_RENDER_NOW (no stream, treat as failure)
 */
function parseCinemanaServer(html) {
  const text = String(html ?? "");
  if (!text.trim()) return { type: "none", reason: "empty" };
  if (/^\s*RE_RENDER_NOW\s*$/.test(text)) {
    return { type: "none", reason: "re-render" };
  }

  const master = text.match(/const\s+masterUrl\s*=\s*["']([^"']+)["']/);
  if (master) return streamResult(master[1]);

  const hlsVar = text.match(/const\s+u\s*=\s*["']([^"']+)["']/);
  if (hlsVar && isStreamUrl(hlsVar[1])) return streamResult(hlsVar[1]);

  const legacy = text.match(/\[file\]\s*=>\s*(\S+)/);
  if (legacy && isStreamUrl(legacy[1])) return streamResult(legacy[1]);

  const acm = text.match(/<iframe[^>]+src=["']([^"']*acm\.php\?url=[^"']+)["']/i);
  if (acm) return { type: "acm", url: acm[1].replace(/&amp;/g, "&") };

  const generic = findUrl(text, isStreamUrl);
  if (generic) return streamResult(generic);

  const iframe = text.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (iframe) return { type: "iframe", url: iframe[1].replace(/&amp;/g, "&") };

  return { type: "none", reason: "unparsed" };
}

/** Episode anchors inside one season block → [{ id, url, number }] */
function parseCinemanaEpisodeAnchors(chunk) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(chunk ?? "")))) {
    const href = attr(m[1], "href");
    if (!href || !/watch=\d+/.test(href)) continue;
    const id = href.match(/watch=(\d+)/)?.[1] ?? null;
    const number =
      parseEpisodeNumber(cleanText(m[2])) ?? parseEpisodeNumber(slugToText(href));
    if (!id || number == null) continue;
    out.push({ id, url: href, number });
  }
  return out;
}

/**
 * Episode page → the whole series index it renders.
 * @returns {{seasons: Array<{id: string, label: string, number: number|null}>,
 *            episodes: Record<string, Array<{id: string, url: string, number: number}>>,
 *            loadMore: Array<{seasonId: string, page: number, current: string}>}}
 */
function parseCinemanaSeasons(html) {
  const text = String(html ?? "");
  const seasons = [];
  const buttonRe = /<button\b([^>]*data-target=["']season-(\d+)["'][^>]*)>([\s\S]*?)<\/button>/gi;
  let m;
  while ((m = buttonRe.exec(text))) {
    const label = cleanText(m[3]);
    seasons.push({ id: m[2], label, number: parseSeasonLabel(label) });
  }

  const episodes = {};
  for (const season of seasons) {
    const marker = `id="season-${season.id}"`;
    const start = text.indexOf(marker);
    if (start < 0) continue;
    const rest = text.slice(start + marker.length);
    const next = rest.search(/id=["']season-\d+["']/);
    let scope = next >= 0 ? rest.slice(0, next) : rest;
    // Keep only the season's own episode grid: the block is followed by
    // recommendations that also link to watch=<id> pages.
    const gridStart = scope.search(/class=["'][^"']*episodes-grid/i);
    if (gridStart >= 0) scope = scope.slice(gridStart);
    const moreIdx = scope.search(/load-more-episodes/i);
    if (moreIdx >= 0) scope = scope.slice(0, moreIdx);
    episodes[season.id] = parseCinemanaEpisodeAnchors(scope);
  }

  const loadMore = [];
  const moreRe = /<button\b([^>]*class=["'][^"']*load-more-episodes[^"']*["'][^>]*)>/gi;
  while ((m = moreRe.exec(text))) {
    const seasonId = attr(m[1], "data-season");
    const page = Number(attr(m[1], "data-page") || 0);
    const current = attr(m[1], "data-current");
    if (seasonId && page) loadMore.push({ seasonId, page, current });
  }

  return { seasons, episodes, loadMore };
}

// ── Akwam (akwam.ss) ─────────────────────────────────────────────────────────

/** sitemap.xml → the child sitemap URLs. */
function parseSitemapIndex(xml) {
  return [...String(xml ?? "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    decodeEntities(m[1]),
  );
}

/**
 * One child sitemap → Akwam candidates in the same shape as the search parser.
 * The index carries the exact title (`<image:title>`) and the season ordinal in
 * the slug, so matching needs no relevance ranking at all.
 */
function parseAkwamSitemap(xml, base = "https://akwam.ss") {
  const out = [];
  const re = /<url>([\s\S]*?)<\/url>/g;
  let m;
  while ((m = re.exec(String(xml ?? "")))) {
    const block = m[1];
    const loc = block.match(/<loc>\s*([^<]+?)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    const url = absoluteUrl(base, decodeEntities(loc));
    const match = url.match(/\/(series|movie)\/(\d+)\/([^/?#]+)/);
    if (!match) continue;
    const imageTitle = block.match(/<image:title>\s*([\s\S]*?)\s*<\/image:title>/)?.[1];
    const slug = match[3];
    out.push({
      url,
      id: match[2],
      kind: match[1] === "movie" ? "movie" : "series",
      title: cleanText(decodeEntities(imageTitle || slugToText(slug))),
      season: parseSeasonLabel(slugToText(slug)),
    });
  }
  return out;
}

/** Search results → [{ url, title, kind, season }] */
function parseAkwamSearch(html, base = "https://akwam.ss") {
  const out = [];
  for (const anchor of collectAnchors(html)) {
    const href = anchor.href;
    if (!href) continue;
    const match = href.match(/\/(series|movie)\/(\d+)\/([^/?#]+)/);
    if (!match) continue;
    const url = absoluteUrl(base, href);
    const slug = match[3];
    out.push({
      url,
      id: match[2],
      kind: match[1] === "movie" ? "movie" : "series",
      title: anchorTitle(anchor) || slugToText(slug),
      season: parseSeasonLabel(slugToText(slug)),
    });
  }
  return out;
}

/** Series page → [{ url, number, title }] */
/**
 * Series page → episode links.
 * Akwam renders every episode twice (a text row and its thumbnail) and links
 * either as `/episode/<id>` or as `/episode/<id>/<series>/<episode>`; the
 * number is in the row text, the thumbnail alt or the slug, in that order.
 */
function parseAkwamEpisodes(html, base = "https://akwam.ss") {
  const byUrl = new Map();
  for (const anchor of collectAnchors(html)) {
    const href = anchor.href;
    if (!href || !/\/episode\/\d+(\/|$)/.test(href)) continue;
    const url = absoluteUrl(base, href);
    const number =
      parseEpisodeNumber(anchor.text) ??
      parseEpisodeNumber(anchor.imgAlt) ??
      parseEpisodeNumber(slugToText(href));
    const existing = byUrl.get(url);
    if (existing && (existing.number != null || number == null)) continue;
    byUrl.set(url, {
      url,
      number,
      title: anchorTitle(anchor) || slugToText(href),
    });
  }
  return [...byUrl.values()];
}

/** Watch page → direct MP4 from JSON-LD contentUrl. */
function parseAkwamContentUrl(html) {
  const fromLd = findJsonLdValue(extractJsonLd(html), "contentUrl");
  if (fromLd && /^https?:\/\//i.test(fromLd)) return fromLd;
  const inline = String(html ?? "").match(/"contentUrl"\s*:\s*"([^"]+)"/);
  return inline ? inline[1].replace(/\\\//g, "/") : null;
}

/** Episode page → the /watch/<fileId>/… link. */
function parseAkwamWatchLink(html, base = "https://akwam.ss") {
  for (const anchor of collectAnchors(html)) {
    if (anchor.href && /\/watch\//.test(anchor.href)) {
      return absoluteUrl(base, anchor.href);
    }
  }
  const m = String(html ?? "").match(/href=["']([^"']*\/watch\/[^"']+)["']/i);
  return m ? absoluteUrl(base, m[1]) : null;
}

/**
 * Watch page → every direct MP4 it offers, best quality first.
 * Akwam lists one link per quality (1080p / 720p / 480p) with a per-link token,
 * so entries are deduplicated by file name.
 * @returns {Array<{label: string, url: string, height: number}>}
 */
function parseAkwamQualities(html) {
  const out = [];
  const seen = new Set();
  const re = /https?:\/\/[^"'\\\s<>]+\.mp4/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const url = m[0];
    const name = url.split("/").pop() || "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const height = Number(name.match(/(\d{3,4})p/i)?.[1] || 0);
    out.push({
      label: height ? `${height}p` : `Quality ${out.length + 1}`,
      url,
      height,
    });
  }
  return out.sort((a, b) => b.height - a.height);
}

/**
 * Movie page → every /watch/<fileId>/… link (one per quality).
 * Movie pages carry no JSON-LD contentUrl themselves; the stream lives on the
 * watch page each quality links to.
 */
function parseAkwamWatchLinks(html, base = "https://akwam.ss") {
  const out = [];
  for (const anchor of collectAnchors(html)) {
    if (!anchor.href || !/\/watch\//.test(anchor.href)) continue;
    const url = absoluteUrl(base, anchor.href);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

// ── Mycima (mycima.directory) ────────────────────────────────────────────────

/** Homepage → the live-search endpoint the theme exposes. */
function parseMycimaEndpoint(html) {
  const m = String(html ?? "").match(/MycimaLiveSearch\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!m) return null;
  const json = safeJsonParse(m[1]);
  return json?.endpoint ? String(json.endpoint) : null;
}

const NAV_PATH = /^\/(?:production|category|tag|author|page|feed|comments|filtering|movies|series|wp-content|wp-json)(?:\/|$)/i;

/**
 * POST /filtering/ page → [{ url, title }].
 * The results live in the filter block; everything else on the page is
 * navigation (production dropdowns, categories, feeds).
 */
function parseMycimaSearch(html, base = "https://mycima.directory") {
  const text = String(html ?? "");
  const scope = text.match(/<div[^>]+id=["']MainFiltar["'][\s\S]*$/i)?.[0] ?? text;
  const out = [];
  const seen = new Set();
  for (const anchor of collectAnchors(scope)) {
    if (!anchor.href) continue;
    const url = absoluteUrl(base, anchor.href);
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    let pathname = "";
    try {
      pathname = new URL(url).pathname;
    } catch {
      continue;
    }
    if (NAV_PATH.test(pathname)) continue;
    const strong = anchor.inner.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1] ?? null;
    const title =
      cleanText(anchor.titleAttr) || cleanText(strong) || anchorTitle(anchor);
    if (!title) continue;
    seen.add(url);
    out.push({ url, title });
  }
  return out;
}

/** Watch page → the ?edn_player= player URL (my_player is a decoy). */
function parseMycimaWatch(html) {
  const re = /data-watch=["']([^"']+)["']/gi;
  let m;
  let fallback = null;
  while ((m = re.exec(String(html ?? "")))) {
    const url = m[1].replace(/&amp;/g, "&");
    if (/edn_player=/.test(url)) return url;
    if (!fallback) fallback = url;
  }
  return fallback;
}

/**
 * Player page → direct MP4/HLS from `const videoUrl`.
 * Only that explicit assignment counts: a bare "any stream-looking URL on the
 * page" fallback hands back the provider's own demo video (a voe.sx embed
 * served `test-videos.co.uk/…Big_Buck_Bunny…mp4`), which then verifies fine and
 * plays the wrong film.
 */
function parseMycimaPlayer(html) {
  const text = String(html ?? "");
  const m = text.match(/const\s+videoUrl\s*=\s*["']([^"']+)["']/);
  return m ? m[1].replace(/\\\//g, "/") : null;
}

// ── Wecima / Mycima shared (the arabseed + mycima themes) ────────────────────
// Both brands render the same blocks: a season list keyed by `data-season`,
// an AJAX endpoint that returns the episode list of one season, and watch
// pages whose servers are `data-watch` URLs.

/** Watch page → every `data-watch` server, in page order, without duplicates. */
function parseWatchServers(html) {
  const out = [];
  const re = /data-watch=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const url = m[1].replace(/&amp;/g, "&").trim();
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * The same servers with the name the page gives each one
 * (`<li data-watch="…">Vidsharing</li>`), in page order.
 * A server rendered without the list markup still counts; it just has no name.
 * @returns {Array<{url: string, label: string|null}>}
 */
function parseWatchServerList(html) {
  const text = String(html ?? "");
  const out = [];
  const re = /<li\b[^>]*\bdata-watch=["']([^"']+)["'][^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(text))) {
    const url = m[1].replace(/&amp;/g, "&").trim();
    if (!url || out.some((entry) => entry.url === url)) continue;
    const label = cleanText(m[2].replace(/<[^>]+>/g, " "));
    out.push({ url, label: label || null });
  }
  for (const url of parseWatchServers(text)) {
    if (!out.some((entry) => entry.url === url)) out.push({ url, label: null });
  }
  return out;
}

/** govid.live `/play/=<token>` wrapper → the provider embed it frames. */
function parseGovidIframe(html) {
  const re = /<iframe\b[^>]*?src=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const url = m[1].replace(/&amp;/g, "&");
    // the hidden mycima.help iframe is an ad, not a player
    if (/mycima\.help/i.test(url)) continue;
    return url;
  }
  return null;
}

/**
 * govid's own embed hides its master playlist in a hex string and only serves
 * it when the Referer is the embed page itself.
 */
function parseGovidHex(html) {
  const m = String(html ?? "").match(/const\s+Mohix\s*=\s*["']([0-9a-fA-F]+)["']/);
  if (!m || m[1].length % 2) return null;
  let url = "";
  for (let i = 0; i < m[1].length; i += 2) {
    url += String.fromCharCode(parseInt(m[1].slice(i, i + 2), 16));
  }
  return /^https?:\/\//i.test(url) ? url : null;
}

/**
 * Packed StreamHG-family players (fastvid / fastved / fastvip) keep their
 * sources in a `links` object and hand jwplayer an expression
 * (`links.hls4||links.hls3||links.hls2`), so the JW `file:` parser cannot see
 * them. Absolute playlists, hls2 first.
 */
function parsePackedLinks(html) {
  const text = String(html ?? "");
  const out = [];
  const re = /eval\(function\(p,a,c,k,e,(?:d|r)\)/g;
  let m;
  while ((m = re.exec(text))) {
    const unpacked = unpackDeanEdwards(text.slice(m.index, m.index + 400000));
    if (!unpacked) continue;
    for (const hit of unpacked.matchAll(
      /["'](https?:\/\/[^"'\s]+\.(?:m3u8|txt)(?:\?[^"'\s]*)?)["']/g,
    )) {
      if (!out.includes(hit[1])) out.push(hit[1]);
    }
  }
  const rank = (url) => (/hls2/i.test(url) ? 0 : /\.m3u8(\?|$)/i.test(url) ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** uqload serves the JW config on `/embed-<id>.html`; govid links to `/e/<id>`. */
function uqloadEmbedUrl(url) {
  const m = String(url ?? "").match(/^(https?:\/\/[^/]*uqload[^/]*)\/e\/([A-Za-z0-9_-]+)\/?$/i);
  return m ? `${m[1]}/embed-${m[2]}.html` : null;
}

/** `?mycimafsd=<base64>` wrapper → the real embed URL behind it. */
function unwrapMycimafsd(url) {
  const text = String(url ?? "");
  const m = text.match(/[?&]mycimafsd=([^&#]+)/);
  if (!m) return text;
  try {
    const decoded = Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8");
    if (/^https?:\/\//i.test(decoded)) return decoded;
  } catch {
    // not base64: keep the wrapper
  }
  return text;
}

/** Page → the theme's AJAX base and the post id its season endpoint needs. */
function parseAjaxtConfig(html) {
  const text = String(html ?? "");
  const ajaxBase = text.match(/AjaxtURL\s*=\s*["']([^"']+)["']/)?.[1] ?? null;
  const postId = text.match(/post_id\s*:\s*["'](\d+)["']/)?.[1] ?? null;
  if (!ajaxBase || !postId) return null;
  return { ajaxBase, postId };
}

/** WP REST `/wp-json/wp/v2/search` payload → [{ id, url, title }] */
function parseWecimaRestSearch(body) {
  const json = safeJsonParse(body);
  if (!Array.isArray(json)) return [];
  return json
    .map((item) => ({
      id: item?.id != null ? String(item.id) : null,
      url: item?.url || null,
      title: cleanText(item?.title ?? ""),
    }))
    .filter((item) => /^https?:\/\//i.test(String(item.url)) && item.title);
}

// ── AlooyTV (bt.alooy-tv.xyz) ───────────────────────────────────────────────

/**
 * Search page → [{ url, title }].
 * Every card links twice (poster anchor + title anchor) and the poster anchor
 * sometimes carries the link itself as its only label, so a card is emitted
 * once, with the first title that is not a bare URL.
 */
function parseAlooySearch(html, base = "https://bt.alooy-tv.xyz") {
  const byUrl = new Map();
  const fallback = new Map();
  for (const anchor of collectAnchors(html)) {
    const href = anchor.href;
    if (!href || !/\/watch\/[a-z0-9]+\.html/i.test(href)) continue;
    const url = absoluteUrl(base, href);
    const title = anchorTitle(anchor);
    if (title && !looksLikeUrl(title)) {
      if (!byUrl.has(url)) byUrl.set(url, { url, title });
      continue;
    }
    if (!fallback.has(url)) fallback.set(url, { url, title: slugToText(href) });
  }
  for (const [url, entry] of fallback) {
    if (!byUrl.has(url)) byUrl.set(url, entry);
  }
  return [...byUrl.values()];
}

/**
 * `/home/autocompleteajax?term=` payload → [{ url, title, type, image }].
 * The site's own search page renders its results with JavaScript; this
 * endpoint is the catalogue search behind it, capped at five items.
 */
function parseAlooyAutocomplete(body, base) {
  const json = safeJsonParse(body);
  if (!Array.isArray(json)) return [];
  const out = [];
  const seen = new Set();
  for (const item of json) {
    const url = absoluteUrl(base, String(item?.url ?? ""));
    const title = cleanText(String(item?.title ?? ""));
    if (!/^https?:\/\//i.test(url) || !title || seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      title,
      type: item?.type ? cleanText(String(item.type)) : null,
      image: item?.image ? String(item.image) : null,
    });
  }
  return out;
}

/**
 * Watch page → direct sources plus the season/episode blocks.
 * Episodes are selected with `?key=<epkey>`; without a key the page often
 * serves a truncated stream URL, so the resolver must use one when present.
 */
function parseAlooyWatch(html) {
  const text = String(html ?? "");
  const sources = [];
  const sourceRe = /<source\b[^>]*src=["']([^"']+)["']/gi;
  let m;
  while ((m = sourceRe.exec(text))) {
    const url = m[1].replace(/&amp;/g, "&");
    if (!sources.includes(url)) sources.push(url);
  }

  const seasons = [];
  const blocks = text.split(/<div\s+class=["']season["']/i).slice(1);
  for (const block of blocks) {
    const label = cleanText(block.match(/<span>([\s\S]*?)<\/span>/i)?.[1] ?? "");
    const episodes = [];
    const epRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let em;
    while ((em = epRe.exec(block))) {
      const href = attr(em[1], "href");
      if (!href || !/\?key=/.test(href)) continue;
      const key = href.match(/[?&]key=([^&#]+)/)?.[1] ?? null;
      const number =
        parseEpisodeNumber(cleanText(em[2])) ?? parseEpisodeNumber(slugToText(href));
      episodes.push({ url: href, key, number });
    }
    if (episodes.length || label) {
      seasons.push({ label, number: parseSeasonLabel(label), episodes });
    }
  }

  return { sources, seasons };
}

// ── Wecima (wecima.energy) ───────────────────────────────────────────────────

/** Homepage → the admin-ajax endpoint and the nonce its live search needs. */
function parseWecimaNonce(html) {
  const m = String(html ?? "").match(/WecimaPro\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!m) return null;
  const json = safeJsonParse(m[1]);
  if (!json?.ajax || !json?.nonce) return null;
  return { ajax: String(json.ajax), nonce: String(json.nonce) };
}

/**
 * admin-ajax `wecima_live_search` payload → [{ id, url, title, image, year }].
 * The old `/ajax/search-api.php` array shape is still accepted.
 */
function parseWecimaSearch(body) {
  const json = safeJsonParse(body);
  const items = Array.isArray(json)
    ? json
    : Array.isArray(json?.data?.items)
      ? json.data.items
      : Array.isArray(json?.items)
        ? json.items
        : [];
  return items
    .map((item) => ({
      id: item?.id != null ? String(item.id) : null,
      url: item?.url || null,
      title: cleanText(item?.title ?? item?.text),
      image: item?.image || item?.poster || null,
      year: /^\d{4}$/.test(String(item?.year ?? "")) ? Number(item.year) : null,
    }))
    .filter((item) => /^https?:\/\//i.test(String(item.url)) && item.title);
}

/**
 * Watch page → servers with their real embed URL.
 * `data-url` is base64 with the leading "aHR0c" ("http") stripped and the
 * visible labels are deliberately shuffled, so labels are informational only.
 */
function parseWecimaServers(html) {
  const out = [];
  const re = /<btn\b([^>]*)>([\s\S]*?)<\/btn>/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const raw = attr(m[1], "data-url");
    const label = cleanText(m[2]) || null;
    const url = decodeMaybeBase64(raw);
    out.push({ label, url, raw });
  }
  return out;
}

/**
 * Series / episode page → season blocks [{ id, url, label, number, active }].
 * The themes key every season by `data-season` and load its episode list over
 * AJAX; a plain GET of `/season/<id>` answers 404.
 */
function parseWecimaSeasons(html, base = "https://wecima.energy") {
  const text = String(html ?? "");
  const out = [];
  const push = (liAttrs, aAttrs, label) => {
    const id = aAttrs.match(/data-season\s*=\s*["'](\d+)["']/i)?.[1];
    if (!id || out.some((season) => season.id === id)) return;
    const href = aAttrs.match(/href\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;
    const clean = cleanText(label);
    out.push({
      id,
      url: href ? absoluteUrl(base, href) : null,
      label: clean,
      number:
        parseSeasonLabel(clean) ??
        parseSeasonLabel(aAttrs.match(/aria-label\s*=\s*["']([^"']+)["']/i)?.[1] ?? ""),
      active: /active/i.test(liAttrs),
    });
  };

  const wrapped = /<li\b([^>]*)>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = wrapped.exec(text))) push(m[1], m[2], m[3]);
  if (out.length) return out;

  // a theme that drops the <li> wrapper still marks the season on the anchor
  const bare = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((m = bare.exec(text))) push("", m[1], m[2]);
  return out;
}

/**
 * Season page or `Single/Episodes.php` fragment → episode links
 * [{ url, number, title }]. Episode numbers are per season.
 */
function parseWecimaEpisodes(html, base = "https://wecima.energy") {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const title = m[2].match(/<episodetitle>([\s\S]*?)<\/episodetitle>/i)?.[1];
    if (title == null) continue;
    const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    const text = cleanText(title);
    const digits = text.match(/\d+/)?.[0];
    const number = parseEpisodeNumber(text) ?? (digits != null ? Number(digits) : null);
    out.push({
      url: absoluteUrl(base, href),
      number: Number.isFinite(number) ? number : null,
      title: text || slugToText(href),
    });
  }
  return out;
}

// ── Packed JW Player configs (okstream.online and friends) ───────────────────

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PACKED_RE =
  /eval\(function\(p,a,c,k,e,(?:d|r)\)\{[\s\S]*?\}\('((?:[^'\\]|\\.)*)',\s*(\d+),\s*(\d+),\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)/g;

/** Expand one packed payload: base-`radix` tokens → the symbol table. */
function expandPacked(payload, radix, count, symbolList) {
  let out = payload.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  const symbols = symbolList.replace(/\\'/g, "'").replace(/\\\\/g, "\\").split("|");
  const alphabet =
    "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

  const encode = (num) => {
    let encoded = "";
    let n = num;
    do {
      encoded = alphabet[n % radix] + encoded;
      n = Math.floor(n / radix);
    } while (n > 0);
    return encoded;
  };

  for (let c = count - 1; c >= 0; c--) {
    const replacement = symbols[c];
    if (!replacement) continue;
    const token = encode(c);
    if (!token) continue;
    out = out.replace(new RegExp(`\\b${escapeRegExp(token)}\\b`, "g"), replacement);
  }
  return out;
}

/**
 * Unpack a Dean-Edwards packed script (`eval(function(p,a,c,k,e,d){…}(…))`)
 * without executing it.
 */
function unpackDeanEdwards(source) {
  const m = PACKED_RE.exec(String(source ?? ""));
  PACKED_RE.lastIndex = 0;
  if (!m) return null;
  return expandPacked(m[1], Number(m[2]), Number(m[3]), m[4]);
}

/** Every packed block of a document, unpacked (an embed page can carry more). */
function unpackDeanEdwardsAll(source) {
  const text = String(source ?? "");
  const out = [];
  PACKED_RE.lastIndex = 0;
  let m;
  while ((m = PACKED_RE.exec(text))) {
    out.push(expandPacked(m[1], Number(m[2]), Number(m[3]), m[4]));
  }
  PACKED_RE.lastIndex = 0;
  return out;
}

/**
 * fastvid.cam / fastved.cam / uqload embed pages → every stream they offer,
 * best first. The player itself picks `links.hls4 || links.hls3 || links.hls2`,
 * and `hls4` is relative to the embed page, so `base` must be the embed URL.
 */
function parsePackedStreams(html, base = null) {
  const text = String(html ?? "");
  const out = [];
  const push = (raw) => {
    if (!raw) return;
    const url = absoluteUrl(base, raw);
    if (url && !out.includes(url)) out.push(url);
  };

  for (const block of unpackDeanEdwardsAll(text)) {
    const links = {};
    const linkRe = /["']?(hls\d)["']?\s*:\s*["']((?:[^"'\\]|\\.)*)["']/g;
    let m;
    while ((m = linkRe.exec(block))) links[m[1]] = m[2].replace(/\\\//g, "/");
    for (const key of ["hls4", "hls3", "hls2"]) push(links[key]);
    for (const file of parseJwSources(block).files) push(file);
  }
  if (!out.length) {
    for (const file of parseJwSources(text).files) push(file);
  }
  return out;
}

/** Pull `file:` sources and `tracks:` out of a JW Player config. */
function parseJwSources(text) {
  const source = String(text ?? "");
  const files = [];
  const re = /["']?file["']?\s*:\s*["'](https?:[^"']+)["']/g;
  let m;
  while ((m = re.exec(source))) {
    const url = m[1].replace(/\\\//g, "/");
    if (!files.includes(url)) files.push(url);
  }
  const tracks = [];
  const trackRe = /["']?file["']?\s*:\s*["'](https?:[^"']+\.(?:vtt|srt)[^"']*)["']/gi;
  while ((m = trackRe.exec(source))) tracks.push(m[1].replace(/\\\//g, "/"));

  const stream = files.find((url) => /\.m3u8(\?|$)/i.test(url)) || files[0] || null;
  return { file: stream, files, tracks };
}

/** okstream.online embed page → the master m3u8 (query string must be kept). */
function parseOkstreamEmbed(html) {
  const text = String(html ?? "");
  const re = /eval\(function\(p,a,c,k,e,(?:d|r)\)/g;
  let m;
  while ((m = re.exec(text))) {
    const chunk = text.slice(m.index, m.index + 200000);
    const unpacked = unpackDeanEdwards(chunk);
    if (!unpacked) continue;
    const { file, tracks } = parseJwSources(unpacked);
    if (file && /\.m3u8/i.test(file)) return { url: file, kind: "m3u8", tracks };
  }
  const direct = parseJwSources(text);
  if (direct.file && /\.m3u8/i.test(direct.file)) {
    return { url: direct.file, kind: "m3u8", tracks: direct.tracks };
  }
  return null;
}

// ── FaselHD (web12120x.faselhdx.life) ────────────────────────────────────────
// Content lives under category-prefixed paths (`/asian-series/`,
// `/asian-episodes/`, `/arabic-movies/`, …) next to the plain ones
// (`/series/`, `/seasons/`, `/episodes/`, `/movies/`). A season page either
// links to its seasons or renders its episodes directly.

const FASEL_PATH = /\/((?:[a-z0-9]+-)*(?:movies|series|seasons|episodes))\/([^/?#]+)/i;

/** "asian-episodes" → "episodes", "seasons" → "seasons", "arabic-movies" → "movies". */
function faselKind(segment) {
  const value = String(segment ?? "").toLowerCase();
  if (value.endsWith("movies") || value.endsWith("movie")) return "movies";
  if (value.endsWith("episodes") || value.endsWith("episode")) return "episodes";
  return "seasons";
}

/**
 * The content link an href points at, or null.
 * The pathname is matched, never the raw href: the share links of a page embed
 * a whole episode URL inside their query string.
 */
function faselLink(href, base, want = null) {
  if (!href) return null;
  let parsed;
  try {
    parsed = new URL(String(href).trim(), base || undefined);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const match = parsed.pathname.match(FASEL_PATH);
  if (!match) return null;
  const kind = faselKind(match[1]);
  if (want && kind !== want) return null;
  return { url: parsed.href, kind, slug: match[2] };
}

/** admin-ajax dtc_live fragment → [{ url, title, kind }] */
function parseFaselSearch(html, base) {
  const out = [];
  for (const anchor of collectAnchors(html)) {
    const link = faselLink(anchor.href, base);
    if (!link) continue;
    out.push({
      url: link.url,
      kind: link.kind,
      title: anchorTitle(anchor) || slugToText(link.slug),
    });
  }
  return out;
}

/**
 * Watch/episode page → the obfuscated player URLs.
 * The m3u8 itself only exists inside the JW config the player page builds at
 * runtime, so the renderer has to load these in the webview.
 */
function parseFaselPlayerUrls(html, base) {
  const text = String(html ?? "");
  const out = [];
  const re = /video_player\?player_token=([A-Za-z0-9%+/=_-]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const url = absoluteUrl(base, `/video_player?player_token=${m[1]}`);
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * The same players with the name the page gives each one
 * (`<li onclick="player_iframe.location.href = '…'">…سيرفر المشاهدة #01</li>`).
 * @returns {Array<{url: string, label: string|null}>}
 */
function parseFaselServerList(html, base) {
  const text = String(html ?? "");
  const out = [];
  const re =
    /<li\b[^>]*onclick=["'][^"']*player_iframe\.location\.href\s*=\s*['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(text))) {
    const url = parseFaselPlayerUrls(m[1], base)[0];
    if (!url || out.some((entry) => entry.url === url)) continue;
    const label = cleanText(m[2].replace(/<[^>]+>/g, " "));
    out.push({ url, label: label || null });
  }
  for (const url of parseFaselPlayerUrls(text, base)) {
    if (!out.some((entry) => entry.url === url)) out.push({ url, label: null });
  }
  return out;
}

/** A seasons page → [{ url, label, number }].
 * Legacy navigation cards may omit the ordinal from their slug; the season
 * resolver then reads the destination page's own heading and episode slugs.
 */
function parseFaselSeasons(html, base) {
  const text = String(html ?? "");
  const out = [];
  const seen = new Set();
  const re = /window\.location\.href\s*=\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(text))) {
    const link = faselLink(m[1], base, "seasons");
    if (!link || seen.has(link.url)) continue;
    seen.add(link.url);
    const slug = slugToText(link.slug);
    // A preceding title block belongs to the previous card. Leave ambiguous
    // links unnumbered until the resolver reads their own page.
    out.push({ url: link.url, label: slug, number: parseSeasonLabel(slug) });
  }
  return out;
}

/** Season page → episode links [{ url, number, title }] */
function parseFaselEpisodes(html, base) {
  const out = [];
  for (const anchor of collectAnchors(html)) {
    const link = faselLink(anchor.href, base, "episodes");
    if (!link) continue;
    out.push({
      url: link.url,
      number:
        parseEpisodeNumber(anchor.text) ?? parseEpisodeNumber(slugToText(link.slug)),
      title: anchorTitle(anchor) || slugToText(link.slug),
    });
  }
  return out;
}

/**
 * A seasons/series page → the episode links it renders directly.
 * The season ordinal lives in the slug ("…-الموسم-الرابع-الحلقة-1"), so the
 * season hop is not needed when these are present.
 */
function parseFaselDirectEpisodes(html, base) {
  const out = [];
  const seen = new Set();
  for (const anchor of collectAnchors(html)) {
    const link = faselLink(anchor.href, base, "episodes");
    if (!link || seen.has(link.url)) continue;
    seen.add(link.url);
    const slug = slugToText(link.slug);
    out.push({
      url: link.url,
      season: parseSeasonLabel(slug) ?? parseSeasonLabel(anchor.text),
      number: parseEpisodeNumber(anchor.text) ?? parseEpisodeNumber(slug),
      title: anchorTitle(anchor) || slug,
    });
  }
  return out;
}

/**
 * The season a FaselHD page is for, read from the page itself.
 * A season link whose slug carries no ordinal ("/series/dexter-resurrection"
 * is season 1) can only be numbered by the page it points at: the slugs of the
 * episodes it lists carry the ordinal, and so does its own heading.
 * @returns {number|null}
 */
function parseFaselPageSeason(html, base) {
  const text = String(html ?? "");
  const counts = new Set();
  for (const entry of parseFaselDirectEpisodes(text, base)) {
    if (entry.season == null) continue;
    counts.add(entry.season);
  }
  if (counts.size === 1) return [...counts][0];
  if (counts.size > 1) return null;
  const heading =
    text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
    text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ??
    "";
  return parseSeasonLabel(cleanText(heading.replace(/<[^>]+>/g, " ")));
}

// ── Lodynet (lodynet.watch) ──────────────────────────────────────────────────

/** RequestSearch.php payload → [{ url, title, category, image }] */
function parseLodynetSearch(body, base = "https://lodynet.watch") {
  const json = safeJsonParse(body);
  const items = Array.isArray(json) ? json[1] : null;
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      url: absoluteUrl(base, `/${String(item?.Url ?? "").replace(/^\/+/, "")}`),
      title: cleanText(item?.Title),
      category: cleanText(item?.Category) || null,
      image: item?.Cover || null,
    }))
    .filter((item) => item.url && item.title);
}

/**
 * `/?s=<query>` (→ `/search/<query>/`) page → server-rendered results.
 * The "حصريات" marquee and the header's autocomplete template carry the
 * `SuggestionsItems` / `SearchResultItems` classes and are not search hits.
 */
function parseLodynetSearchPage(html, base = "https://lodynet.watch") {
  let origin;
  try {
    origin = new URL(base).hostname;
  } catch {
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const anchor of collectAnchors(html)) {
    if (!anchor.href) continue;
    if (/class=["'][^"']*(?:SuggestionsItems|SearchResultItems)/i.test(anchor.attrs)) {
      continue;
    }
    const url = absoluteUrl(base, anchor.href);
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.hostname !== origin) continue;
    if (parsed.pathname === "/" || parsed.pathname === "") continue;
    if (
      /\/(?:category|tag|release-year|author|page|feed|wp-content|wp-json|xmlrpc)(?:\/|$)/i.test(
        parsed.pathname,
      )
    ) {
      continue;
    }
    if (/\.(?:css|js|png|jpe?g|webp|svg|ico|woff2?|webmanifest)$/i.test(parsed.pathname)) {
      continue;
    }
    const title = anchorTitle(anchor);
    if (!title) continue;
    seen.add(url);
    out.push({ url, title });
  }
  return out;
}

/** Watch page → servers with decoded embed URLs. */
function parseLodynetServers(html) {
  const text = String(html ?? "");
  const block = text.match(/ServersWatch\s*:\s*\[([\s\S]*?)\]/);
  if (!block) return [];
  const out = [];
  const re = /\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(block[1]))) {
    // keys may be quoted (JSON) or bare (object literal)
    const name = m[1].match(/"?Name"?\s*:\s*"([^"]*)"/)?.[1] ?? null;
    const embed = m[1].match(/"?Embed"?\s*:\s*"([^"]*)"/)?.[1] ?? null;
    const url = decodeMaybeBase64(embed);
    if (url) out.push({ name, url });
  }
  return out;
}

// ── Shahid4u (shiid4u.here) ──────────────────────────────────────────────────

/**
 * `/search?s=<query>` page → [{ url, title, kind, category, episode }].
 * Every result is a card (`a.show-card`) that points straight at one episode
 * (`/episode/<slug>`) or one film (`/film/<slug>`); the season and episode
 * numbers live in the card title and in the `span.ep` badge.
 */
function parseShahidSearch(html, base = "https://shiid4u.here") {
  const text = String(html ?? "");
  const out = [];
  const seen = new Set();
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(text))) {
    const attrs = m[1];
    if (!/class\s*=\s*["'][^"']*\bshow-card\b/i.test(attrs)) continue;
    const href = attr(attrs, "href");
    if (!href) continue;
    const url = absoluteUrl(base, href);
    if (seen.has(url)) continue;
    const inner = m[2];
    const title = cleanText(
      inner.match(/<p[^>]+class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "",
    );
    if (!title) continue;
    const badge = cleanText(
      (inner.match(/<span[^>]+class=["'][^"']*\bep\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "")
        .replace(/<br\s*\/?>/gi, " "),
    );
    const category = cleanText(
      inner.match(/<span[^>]+class=["'][^"']*\bcateg\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "",
    );
    seen.add(url);
    out.push({
      url,
      title,
      kind: /\/film\//i.test(url) ? "film" : /\/episode\//i.test(url) ? "episode" : null,
      category: category || null,
      episode: parseEpisodeNumber(badge) ?? parseEpisodeNumber(title) ?? null,
    });
  }
  return out;
}

/**
 * Episode page → every episode of that season [{ url, number, title }].
 * The list anchors are `<a href="…" class="epss ">`: the href comes first, and
 * the active episode carries an extra `active` class.
 */
function parseShahidEpisodeList(html, base = "https://shiid4u.here") {
  const out = [];
  const seen = new Set();
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const attrs = m[1];
    if (!/class\s*=\s*["'][^"']*\bepss\b/i.test(attrs)) continue;
    const href = attr(attrs, "href");
    if (!href) continue;
    const url = absoluteUrl(base, href);
    if (seen.has(url)) continue;
    seen.add(url);
    const label = cleanText(m[2]);
    out.push({
      url,
      number: parseEpisodeNumber(label) ?? parseEpisodeNumber(slugToText(href)),
      title: label || slugToText(href),
    });
  }
  return out;
}

/** Post page → every episode of the series [{ url, number, title }]. */
function parseShahidEpisodes(html, base = "https://shahid4u.top") {
  const text = String(html ?? "");
  const block = text.match(
    /<ul[^>]+class=["'][^"']*episodes-list[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i,
  );
  if (!block) return [];
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(block[1]))) {
    const href = attr(m[1], "href");
    if (!href) continue;
    const label =
      cleanText(m[1].match(/aria-label\s*=\s*"([^"]*)"/i)?.[1] ?? "") ||
      cleanText(m[2]);
    out.push({
      url: absoluteUrl(base, href),
      number: parseEpisodeNumber(label) ?? parseEpisodeNumber(slugToText(href)),
      title: label || slugToText(href),
    });
  }
  return out;
}

/**
 * Episode/film page → the /watch/<slug> link.
 * The player button (`class="btn watch"`) is preferred: an episode page also
 * links the neighbouring episodes, and those links are `/watch/` URLs too.
 */
function parseShahidWatchLink(html, base = "https://shahied-4u.net") {
  const text = String(html ?? "");
  const button =
    text.match(/<a\b[^>]*class=["'][^"']*\bbtn\s+watch\b[^"']*["'][^>]*href=["']([^"']*\/watch\/[^"']+)["']/i) ??
    text.match(/<a\b[^>]*href=["']([^"']*\/watch\/[^"']+)["'][^>]*class=["'][^"']*\bbtn\s+watch\b[^"']*["']/i);
  if (button) return absoluteUrl(base, button[1]);
  for (const anchor of collectAnchors(html)) {
    if (anchor.href && /\/watch\//.test(anchor.href)) {
      return absoluteUrl(base, anchor.href);
    }
  }
  const m = text.match(/href=["']([^"']*\/watch\/[^"']+)["']/i);
  return m ? absoluteUrl(base, m[1]) : null;
}

/**
 * Watch page → everything the /watch/resolve call needs.
 * Tokens that belong to a `data-honeytoken` element are collected separately so
 * the resolver can never use them (they invalidate the session on purpose).
 */
function parseShahidWatchMeta(html) {
  const text = String(html ?? "");
  const serversMatch = text.match(/const\s+servers\s*=\s*(\[[\s\S]*?\])\s*;/);
  const servers = safeJsonParse(serversMatch?.[1] ?? "") || [];

  const honeyTokens = new Set();
  const honeyRe = /<[^>]*data-honeytoken[^>]*>/gi;
  let m;
  while ((m = honeyRe.exec(text))) {
    const token = attr(m[0], "data-token");
    if (token) honeyTokens.add(token);
  }

  return {
    servers: Array.isArray(servers) ? servers : [],
    key: text.match(/const\s+watchResolveKey\s*=\s*"([^"]+)"/)?.[1] ?? null,
    csrf: text.match(/const\s+csrfToken\s*=\s*"([^"]+)"/)?.[1] ?? null,
    resolveUrl: (text.match(/const\s+resolveUrl\s*=\s*"([^"]+)"/)?.[1] ?? "")
      .replace(/\\\//g, "/"),
    honeyTokens: [...honeyTokens],
  };
}

/** /m/<hash> wrapper → the embed iframe URL. */
function parseShahidWrapper(html) {
  const m = String(html ?? "").match(/<iframe[^>]+src=["']([^"']+)["']/i);
  return m ? m[1].replace(/&amp;/g, "&") : null;
}

// ── Vinovo (vinovo.to) — shared by Shahid4u and Lodynet ─────────────────────

/** /e/<code> → meta token, file code and the CDN base. */
function parseVinovoEmbed(html) {
  const text = String(html ?? "");
  return {
    token: metaContent(text, "token"),
    fileCode: metaContent(text, "file_code"),
    noab: metaContent(text, "noab"),
    dataBase: text.match(/data-base=["']([^"']+)["']/i)?.[1] ?? null,
  };
}

/** /api/file/url/<code> response → stream token. */
function parseVinovoToken(body) {
  const json = safeJsonParse(body);
  if (!json || json.status !== "ok" || !json.token) return null;
  return String(json.token);
}

/** https://vinovo.to/e/<code> → code */
function parseVinovoCode(url) {
  const m = String(url ?? "").match(/vinovo\.[a-z]+\/e\/([A-Za-z0-9]+)/i);
  return m ? m[1] : null;
}

module.exports = {
  parseWecimaRestSearch,
  parseAjaxtConfig,
  parseWatchServers,
  parseWatchServerList,
  parseGovidIframe,
  parseGovidHex,
  parsePackedLinks,
  uqloadEmbedUrl,
  unwrapMycimafsd,
  parseCinemanaSearch,
  parseCinemanaFound,
  parseCinemanaServer,
  parseCinemanaEpisodeAnchors,
  parseCinemanaSeasons,
  parseSitemapIndex,
  parseAkwamSitemap,
  parseAkwamSearch,
  parseAkwamEpisodes,
  parseAkwamContentUrl,
  parseAkwamWatchLink,
  parseAkwamWatchLinks,
  parseAkwamQualities,
  parseMycimaEndpoint,
  parseMycimaSearch,
  parseMycimaWatch,
  parseMycimaPlayer,
  parseAlooySearch,
  parseAlooyAutocomplete,
  parseAlooyWatch,
  parseWecimaNonce,
  parseWecimaSearch,
  parseWecimaServers,
  parseWecimaSeasons,
  parseWecimaEpisodes,
  unpackDeanEdwards,
  unpackDeanEdwardsAll,
  parseJwSources,
  parsePackedStreams,
  parseOkstreamEmbed,
  parseFaselSearch,
  parseFaselPlayerUrls,
  parseFaselServerList,
  parseFaselSeasons,
  parseFaselEpisodes,
  parseFaselDirectEpisodes,
  parseFaselPageSeason,
  parseLodynetSearch,
  parseLodynetSearchPage,
  parseLodynetServers,
  parseShahidSearch,
  parseShahidEpisodes,
  parseShahidEpisodeList,
  parseShahidWatchLink,
  parseShahidWatchMeta,
  parseShahidWrapper,
  parseVinovoEmbed,
  parseVinovoToken,
  parseVinovoCode,
};
