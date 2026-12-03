// ── Player sources ────────────────────────────────────────────────────────────
// Pure module: no DOM, no network, no Electron. Everything here is unit-testable
// in plain node (see test/player-sources.test.mjs) and re-exported by api.js.
//
// Per-source flags
//   supportsProgress   progress can be read at all
//   progressViaFrames  player lives in a nested cross-origin iframe -> the main
//                      process frame query is needed to find the <video>
//   progressEvents     provider posts playback events to window.parent
//                      (postMessage). Used when fresh, frames query as fallback.
//   skipResetGuard     don't try to seek back after a provider-side reset
//                      (we can't reliably seek into a nested player)
//   noSandbox          provider breaks inside a sandboxed frame
//   colorParam         query param that takes the accent colour (hex)
//   colorWithHash      colour must be sent with a leading "#"
//   langParam          query param that takes an ISO 639-1 subtitle language
//   subLangParam       query param for the provider's own subtitle language
//                      (mapped through SUB_LANG_MAPS)
//   eventOrigin        origin the postMessage events are expected to come from
//
// Documentation:
// https://vidsrc.sh/vidsrc/docs
// https://bingeapi.com/docs/
// https://vidlink.pro
// https://vixsrc.to
// https://vidfast.vc
// https://rentry.co/aetherdomains
// https://vidrift.net/docs
// https://vidnest.fun
// https://devideosrc.co/docs
// https://frembed.rest/api-docs
// https://on.kinohub.vip/

export const PLAYER_SOURCES = [
  {
    id: "bingeapi",
    label: "BingeAPI",
    tag: null,
    note: "12 servers, no ads",
    supportsProgress: true,
    progressEvents: true,
    progressViaFrames: true,
    skipResetGuard: true,
    noSandbox: true, // docs: a sandbox attribute blocks the player's scripts
    eventOrigin: "https://bingeapi.st",
    colorParam: "color", // hex without #
    langParam: null,
    subLangParam: "sub_lang", // ISO 639-2 style codes, see SUB_LANG_MAPS
    params: {
      autoplay: "1",
      title: "0",
      episodes: "0", // the app has its own episode picker
      next: "0",
      autonext: "0", // the app runs its own autoplay countdown
      right_click: "0",
      sub_os: "1", // OpenSubtitles fallback when a server has no built-in track
    },
    movieUrl: (id) => `https://bingeapi.st/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://bingeapi.st/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidsrc",
    label: "VidSrc",
    tag: null,
    note: null,
    supportsProgress: true,
    progressViaFrames: true, // video is in a nested iframe, needs main-process frame query
    colorParam: null, // vidsrc doesn't support color param
    langParam: "ds_lang", // ISO 639-1 (or 639-2) code, comma list allowed
    params: {
      autoplay: "1",
    },
    movieUrl: (id) => `https://vidsrc.sh/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidsrc.sh/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidlink",
    label: "VidLink",
    tag: null,
    note: "13+ sources",
    supportsProgress: true,
    progressEvents: true,
    progressViaFrames: true,
    skipResetGuard: true,
    eventOrigin: "https://vidlink.pro",
    colorParam: "primaryColor", // hex without #
    langParam: null,
    params: {
      autoplay: "true",
      title: "false",
      poster: "false",
      nextbutton: "false",
    },
    movieUrl: (id) => `https://vidlink.pro/movie/${id}`,
    tvUrl: (id, season, ep) => `https://vidlink.pro/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vixsrc",
    label: "VixSrc",
    tag: null,
    note: null,
    supportsProgress: true,
    progressEvents: true,
    progressViaFrames: true,
    skipResetGuard: true,
    eventOrigin: "https://vixsrc.to",
    colorParam: "primaryColor", // hex without #
    langParam: null, // its `lang` param selects the audio track, not subtitles
    params: {
      autoplay: "true",
    },
    movieUrl: (id) => `https://vixsrc.to/movie/${id}`,
    tvUrl: (id, season, ep) => `https://vixsrc.to/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidfast",
    label: "Vidfast",
    tag: null,
    note: null,
    supportsProgress: true,
    cleanUserAgent: true,
    colorParam: "theme", // hex without # → e.g. "e50914"
    langParam: "sub",
    params: {
      autoPlay: "true",
      poster: "true",
      title: "true",
      pip: "hide",
    },
    movieUrl: (id) => `https://vidfast.vc/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidfast.vc/tv/${id}/${season}/${ep}`,
  },
  {
    id: "aether",
    label: "Aether",
    tag: null,
    note: "Multi Lang", // Has multiple audio languages
    supportsProgress: true,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://aether.ist/media/tmdb-movie-${id}`,
    tvUrl: (id, season, ep) =>
      `https://aether.ist/media/tmdb-tv-${id}/${season}/${ep}`,
  },
  {
    id: "vidrift",
    label: "Vidrift",
    tag: null,
    note: "Multi Lang, Anime ✓", // Has Anime sub/dub and multi language support but not with anilistId
    supportsProgress: true,
    colorParam: "brandColor",
    langParam: "sub",
    params: {
      title: "true",
      hide: "next,episodes,cast",
    },
    movieUrl: (id) => `https://embed.vidrift.net/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://embed.vidrift.net/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidnest",
    label: "Vidnest",
    tag: null, // not anime-only -> works for movies/TV as well
    note: "Anime ✓",
    supportsProgress: true,
    progressViaFrames: false,
    supportsAnime: true, // has a dedicated anime route (AniList id + sub/dub)
    colorParam: null, // no accent-colour query param documented
    langParam: null,
    params: {},
    movieUrl: (id) => `https://vidnest.fun/movie/${id}`,
    tvUrl: (id, season, ep) => `https://vidnest.fun/tv/${id}/${season}/${ep}`,
    // Anime route: AniList id (not TMDB), episode number, "sub" | "dub"
    animeUrl: (anilistId, ep, lang) =>
      `https://vidnest.fun/anime/${anilistId}/${ep}/${lang}`,
  },
  {
    id: "devideosrc",
    label: "DeVideoSrc",
    tag: null,
    note: "🇩🇪",
    supportsProgress: true,
    progressViaFrames: true, // player may sit in a nested provider iframe -> main-process frame query
    skipResetGuard: true, // no quality-change reset -> don't "seek back" after a manual rewind
    idType: "imdb", // needs an IMDb ID (tt…) instead of the TMDB ID
    colorParam: "color", // hex WITH # (URLSearchParams encodes it as %23)
    colorWithHash: true,
    langParam: null,
    params: {
      autoplay: "1",
      muted: "0",
    },
    movieUrl: (id) => `https://devideosrc.co/custom/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://devideosrc.co/custom/serial/${id}/${season}/${ep}`,
  },
  {
    id: "frembed",
    label: "Frembed",
    tag: null, // movies, TV and anime (anime uses the normal movie/serie endpoints)
    note: "🇫🇷",
    supportsProgress: true,
    progressViaFrames: true,
    skipResetGuard: true, // no quality-change reset -> don't "seek back" after a manual rewind
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://frembed.rest/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://frembed.rest/embed/serie/${id}?sa=${season}&epi=${ep}`,
  },
  {
    id: "kinohub",
    label: "KinoHub",
    tag: null,
    note: "🇷🇺",
    supportsProgress: true,
    progressViaFrames: true, // player may sit in a nested provider iframe -> main-process frame query
    idType: "kinopoisk", // needs a Kinopoisk ID (resolved via Wikidata)
    movieOnly: true, // series support not implemented yet
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://on.kinohub.vip/movie/${id}`,
  },
  {
    id: "hianime",
    label: "HiAnime",
    tag: "ANIME",
    note: null,
    supportsProgress: true,
    async: true,
    params: {},
    movieUrl: (_id) => "https://hianime.fm",
    tvUrl: (_id, _season, _ep) => "https://hianime.fm",
  },
];

// Sources that use the native Fullscreen API and therefore need the app to
// intercept enter/leave-html-full-screen and fullscreen the player wrapper.
export const NEEDS_INTERCEPT = [
  "bingeapi",
  "vidsrc",
  "vidlink",
  "vixsrc",
  "vidfast",
  "devideosrc",
  "frembed",
  "kinohub",
];

// ISO 639-1 (app setting) -> provider subtitle language codes.
// Only providers with their own subtitle language param need an entry; unknown
// codes are passed through unchanged (both vidsrc and bingeapi accept 2-letter
// codes as well).
export const SUB_LANG_MAPS = {
  bingeapi: {
    en: "eng",
    de: "ger",
    fr: "fre",
    es: "spa",
    it: "ita",
    pt: "por",
    nl: "dut",
    pl: "pol",
    ru: "rus",
    ja: "jpn",
    ko: "kor",
    zh: "chi",
    "zh-CN": "chi",
    ar: "ara",
    tr: "tur",
    sv: "swe",
    da: "dan",
    cs: "cze",
    hu: "hun",
  },
};

export const mapSubtitleLang = (sourceId, code) => {
  if (!code) return null;
  const map = SUB_LANG_MAPS[sourceId];
  return map?.[code] ?? code;
};

const findSource = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId) ?? PLAYER_SOURCES[0];

export const getSourceUrl = (
  sourceId,
  type,
  id,
  season,
  ep,
  extraParams = {},
  // Optional: accent hex (with or without #) and subtitle ISO lang code
  accentColor = null,
  subtitleLang = null,
) => {
  const src = findSource(sourceId);
  // No usable ID yet (e.g. IMDb/Kinopoisk ID still being resolved) -> no URL
  if (!id) return null;
  // Movie-only source requested for a series -> no URL
  if (type !== "movie" && !src.tvUrl) return null;
  const baseUrl =
    type === "movie" ? src.movieUrl(id) : src.tvUrl(id, season, ep);
  const url = new URL(baseUrl);

  Object.entries(src.params || {}).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  // Inject accent color into the player if the source supports it
  if (accentColor && src.colorParam) {
    const hex = accentColor.replace(/^#/, "");
    url.searchParams.set(src.colorParam, src.colorWithHash ? `#${hex}` : hex);
  }

  if (subtitleLang && src.langParam) {
    url.searchParams.set(src.langParam, subtitleLang);
  }

  // Provider-side subtitle language (mapped to the provider's code set)
  if (subtitleLang && src.subLangParam) {
    url.searchParams.set(
      src.subLangParam,
      mapSubtitleLang(src.id, subtitleLang),
    );
  }

  Object.entries(extraParams).forEach(([key, value]) => {
    if (value != null) {
      url.searchParams.set(key, value);
    }
  });

  return url.toString();
};

/**
 * Build the anime-route URL for sources that support it (e.g. Vidnest).
 * @param {string} sourceId
 * @param {number|string} anilistId AniList media id of the season/movie
 * @param {number|string} episode   episode number inside that AniList entry
 * @param {"sub"|"dub"} dubMode
 * @returns {string|null} null if the source has no anime route or id is missing
 */
export const getAnimeSourceUrl = (
  sourceId,
  anilistId,
  episode,
  dubMode = "sub",
  extraParams = {},
) => {
  const src = PLAYER_SOURCES.find((s) => s.id === sourceId);
  if (!src?.animeUrl || !anilistId || !episode) return null;
  const url = new URL(
    src.animeUrl(anilistId, episode, dubMode === "dub" ? "dub" : "sub"),
  );
  Object.entries(src.params || {}).forEach(([k, v]) =>
    url.searchParams.set(k, v),
  );
  Object.entries(extraParams).forEach(([k, v]) => {
    if (v != null) url.searchParams.set(k, v);
  });
  return url.toString();
};

// Return the next non-async source after `currentId` in PLAYER_SOURCES order
export const getNextNonAsyncSource = (currentId) => {
  const nonAsync = PLAYER_SOURCES.filter((s) => !s.async);
  if (nonAsync.length === 0) return null;
  const idx = nonAsync.findIndex((s) => s.id === currentId);
  // If currentId is itself non-async, return the next one (wrap around).
  // If currentId is async (e.g. HiAnime), just return the first non-async.
  if (idx < 0) return nonAsync[0].id;
  return nonAsync[(idx + 1) % nonAsync.length].id;
};

// ── Source capability helpers ────────────────────────────────────────────────
const flag = (sourceId, key) => findSource(sourceId)?.[key] ?? false;

// Source should be loaded with the cleaned Chromium UA
export const sourceUsesCleanUa = (sourceId) => flag(sourceId, "cleanUserAgent");

export const sourceNeedsImdb = (sourceId) =>
  findSource(sourceId)?.idType === "imdb";

// Which ID a source expects: "tmdb" (default) | "imdb" | "kinopoisk"
export const sourceIdType = (sourceId) =>
  findSource(sourceId)?.idType ?? "tmdb";

export const sourceNeedsKinopoisk = (sourceId) =>
  sourceIdType(sourceId) === "kinopoisk";

// Source can only play movies (no series route yet)
export const sourceIsMovieOnly = (sourceId) => flag(sourceId, "movieOnly");

export const sourceSupportsProgress = (sourceId) =>
  flag(sourceId, "supportsProgress");

export const sourceProgressViaFrames = (sourceId) =>
  flag(sourceId, "progressViaFrames");

// Provider posts playback events to the host window
export const sourceUsesProgressEvents = (sourceId) =>
  flag(sourceId, "progressEvents");

export const sourceEventOrigin = (sourceId) =>
  findSource(sourceId)?.eventOrigin ?? null;

// Provider breaks inside a sandboxed frame
export const sourceNoSandbox = (sourceId) => flag(sourceId, "noSandbox");

export const sourceSkipsResetGuard = (sourceId) =>
  flag(sourceId, "skipResetGuard");

export const sourceIsAsync = (sourceId) => flag(sourceId, "async");

// Source has its own anime route (AniList id + sub/dub) but is not anime-only
export const sourceSupportsAnime = (sourceId) =>
  flag(sourceId, "supportsAnime");

// Source is usable for anime: anime-only (tagged) or anime-capable
export const sourceIsAnimeCapable = (sourceId) => {
  const src = findSource(sourceId);
  return !!(src && (src.tag || src.supportsAnime));
};

// Default sources
export const ANIME_DEFAULT_SOURCE = "hianime";
export const NON_ANIME_DEFAULT_SOURCE = "vidrift";
