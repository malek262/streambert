// ── Player sources ────────────────────────────────────────────────────────────
import { serversParamFor } from "./sourceServers.mjs";
// Pure module: no DOM, no network, no Electron. Everything here is unit-testable
// in plain node (see test/player-sources.test.mjs) and re-exported by api.js.
//
// Per-source flags
//   group               "arabic" | "anime" | "foreign" (picker grouping)
//   supportsProgress   progress can be read at all
//   progressViaFrames  player lives in a nested cross-origin iframe -> the main
//                      process frame query is needed to find the <video>
//   progressEvents     provider posts playback events to window.parent
//                      (postMessage). Used when fresh, frames query as fallback.
//   skipResetGuard     don't try to seek back after a provider-side reset
//                      (we can't reliably seek into a nested player)
//   noSandbox          provider breaks inside a sandboxed frame
//   audioLangParam     query param that takes the preferred AUDIO track language
//                      (ISO 639-1). Only providers that expose several audio
//                      tracks have one; it is fed with TMDB's original_language
//                      so a Korean drama opens on Korean audio, not on a dub.
//   colorParam         query param that takes the accent colour (hex)
//   colorWithHash      colour must be sent with a leading "#"
//   langParam          query param that takes an ISO 639-1 subtitle language
//   subLangParam       query param for the provider's own subtitle language
//                      (mapped through SUB_LANG_MAPS)
//   eventOrigin        origin the postMessage events are expected to come from
//   async              URL is resolved at play time in the main process
//   resolver           "hianime" | "arabic" | "embedwave" (which main-process
//                      resolver; the last two are title-resolved and played in
//                      the app's own player)
//   noDownload         stream cannot be handed to the download manager
//   noSubtitles        provider has no separate subtitle tracks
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
// https://vidsrc.pk/ (embed URL shapes, no key, audio tracks listed per source)
// Arabic / title-resolved providers: docs/ARABIC_SOURCES_REPORT.md

// Order inside the picker. Arabic providers are searched by title, so they are
// offered for every title (they also carry foreign films with Arabic subs).
export const SOURCE_GROUPS = [
  { id: "arabic", label: "Arabic" },
  { id: "anime", label: "Anime" },
  { id: "foreign", label: "Foreign" },
];

// Shared shape for the title-resolved providers. They are resolved in the main
// process (src/ipc/arabicSources.js) and played in the app's own player, so
// they never navigate the webview to a stream. The built-in downloader takes
// the resolved URL with the headers the resolver used, so the download button
// is offered for them.
// `home` is only metadata: the resolver finds the live origin from its seeds.
const arabicSource = ({ id, label, note, home, disabled = false }) => ({
  id,
  label,
  tag: null,
  note,
  group: "arabic",
  resolver: "arabic",
  async: true,
  supportsProgress: true,
  skipResetGuard: true,
  noDownload: false,
  noSubtitles: true,
  disabled,
  params: {},
  movieUrl: () => home,
  tvUrl: () => home,
});

/**
 * Providers the provider directory turned off (`enabled: false` in
 * src/ipc/arabicProviders.json, shipped or downloaded). The main process
 * already refuses to resolve them; this keeps them out of the pickers too,
 * without an app update. Empty until the directory is read.
 */
const remoteDisabled = new Set();

/** Feed the directory's answer in once: `getArabicProviders()` in the renderer. */
export function applyArabicProviderDirectory(status) {
  remoteDisabled.clear();
  for (const provider of status?.providers || []) {
    if (provider?.enabled === false && provider.id) remoteDisabled.add(provider.id);
  }
}

const ARABIC_SOURCES = [
  arabicSource({ id: "cinemana", label: "Cinemana", note: "AR", home: "https://cinamana.online" }),
  arabicSource({ id: "akwam", label: "Akwam", note: "AR", home: "https://akwam.ss" }),
  arabicSource({ id: "alooytv", label: "AlooyTV", note: "AR", home: "https://w.ilooytv.xyz" }),
  arabicSource({ id: "wecima", label: "Wecima", note: "AR", home: "https://wecima.energy" }),
  arabicSource({ id: "mycima", label: "Mycima", note: "AR", home: "https://mycima.directory" }),
  arabicSource({ id: "faselhd", label: "FaselHD", note: "AR", home: "https://faselhd.pro" }),
  // Its server list is filled in by the site's own JavaScript behind a login
  // check and the old extractable server is gone, so nothing can be resolved.
  arabicSource({
    id: "lodynet",
    label: "Lodynet",
    note: "Unavailable",
    home: "https://lodynet.watch",
    disabled: true,
  }),
  arabicSource({ id: "shahid4u", label: "Shahid4u", note: "AR", home: "https://shahid4u.top" }),
];

export const PLAYER_SOURCES = [
  {
    id: "bingeapi",
    group: "foreign",
    label: "BingeAPI",
    tag: null,
    note: "13 servers, no ads",
    supportsProgress: true,
    progressEvents: true,
    progressViaFrames: true,
    skipResetGuard: true,
    noSandbox: true, // docs: a sandbox attribute blocks the player's scripts
    eventOrigin: "https://bingeapi.st",
    // Documented player API: `seek` command + `serverchange` event, and the
    // `servers=` URL option to try a chosen server first.
    seekCommands: true,
    serversParam: "servers",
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
    group: "foreign",
    label: "VidSrc",
    tag: null,
    note: null,
    supportsProgress: true,
    progressViaFrames: true, // video is in a nested iframe, needs main-process frame query
    colorParam: null, // vidsrc doesn't support color param
    langParam: "ds_lang", // ISO 639-1 (or 639-2) code, comma list allowed
    // Byte-identical mirror, used when the primary host fails a health check.
    altHosts: ["https://vsembed.ru"],
    params: {
      autoplay: "1",
    },
    movieUrl: (id) => `https://vidsrc.sh/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidsrc.sh/embed/tv/${id}/${season}/${ep}`,
    // Anime route: AniList id + episode
    animeUrl: (anilistId, ep) => `https://vidsrc.sh/embed/anime/${anilistId}/${ep}`,
    supportsAnime: true,
  },
  {
    id: "vidsrcpk",
    group: "foreign",
    label: "VidSrc.pk",
    tag: null,
    note: "Audio tracks",
    supportsProgress: true,
    progressViaFrames: true, // the video sits in a nested frame; the main process walks them
    // Its own guard refuses to run inside a sandboxed frame, so the sandbox
    // attribute has to stay off for this source.
    noSandbox: true,
    colorParam: null, // only `p` (pin a source) is documented
    langParam: null,
    params: {},
    // Both an IMDb id (tt…) and a TMDB id are accepted; the app passes TMDB.
    movieUrl: (id) => `https://embed.vidsrc.pk/movies/${id}`,
    tvUrl: (id, season, ep) =>
      `https://embed.vidsrc.pk/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidlink",
    group: "foreign",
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
    // Anime route: MyAnimeList id (not AniList) + episode + sub|dub
    animeId: "mal",
    animeUrl: (_anilistId, ep, lang, malId) =>
      `https://vidlink.pro/anime/${malId}/${ep}/${lang}`,
    supportsAnime: true,
  },
  {
    id: "vixsrc",
    group: "foreign",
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
    audioLangParam: "lang", // docs: "Sets preferred language for the audio track"
    params: {
      autoplay: "true",
    },
    movieUrl: (id) => `https://vixsrc.to/movie/${id}`,
    tvUrl: (id, season, ep) => `https://vixsrc.to/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidfast",
    group: "foreign",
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
    group: "foreign",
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
    group: "foreign",
    label: "Vidrift",
    tag: null,
    note: "Multi Lang, Anime ✓", // anime route takes the AniList id
    supportsProgress: true,
    // Its own docs: "a sandbox attribute on the iframe … breaks it", and this
    // is the default source for every non-anime title.
    noSandbox: true,
    colorParam: "brandColor",
    langParam: "sub",
    params: {
      title: "true",
      hide: "next,episodes,cast",
    },
    movieUrl: (id) => `https://embed.vidrift.net/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://embed.vidrift.net/embed/tv/${id}/${season}/${ep}`,
    // Anime route: AniList id + episode
    animeUrl: (anilistId, ep) =>
      `https://embed.vidrift.net/embed/anilist/${anilistId}/${ep}`,
    supportsAnime: true,
  },
  {
    id: "vidnest",
    group: "anime",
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
    group: "foreign",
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
    group: "foreign",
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
    id: "nontongo",
    group: "foreign",
    label: "NontonGo",
    tag: null,
    note: "3 servers",
    supportsProgress: true,
    progressViaFrames: true, // its player sits in a nested frame
    colorParam: null,
    langParam: null,
    params: {},
    // TMDB and IMDb ids are both accepted; the app passes TMDB.
    movieUrl: (id) => `https://nontongo.win/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://nontongo.win/embed/tv/${id}/${season}/${ep}`,
    // Anime route: AniList id + episode
    animeUrl: (anilistId, ep) =>
      `https://nontongo.win/anime/${anilistId}/${ep}/play`,
    supportsAnime: true,
  },
  {
    id: "twoembed",
    group: "foreign",
    label: "2Embed",
    tag: null,
    note: "4 servers",
    supportsProgress: true,
    progressViaFrames: true,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://2embed.cc/embed/${id}`,
    // The series route carries season/episode in the path, not the query.
    tvUrl: (id, season, ep) =>
      `https://2embed.cc/embedtv/${id}&s=${season}&e=${ep}`,
  },
  {
    id: "autoembed",
    group: "foreign",
    label: "AutoEmbed",
    tag: null,
    note: null,
    supportsProgress: true,
    progressViaFrames: true,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://autoembed.me/movie/tmdb/${id}`,
    tvUrl: (id, season, ep) =>
      `https://autoembed.me/tv/tmdb/${id}-${season}-${ep}`,
  },
  {
    // Native resolver: the app asks web.nxsha.app for the provider catalog and
    // the files each provider offers, ranks them itself and plays the best one
    // in its own player (src/ipc/embedwave.js).
    id: "embedwaveNative",
    group: "foreign",
    label: "EmbedWave",
    tag: null,
    note: "Quality picker",
    resolver: "embedwave",
    async: true,
    supportsProgress: true,
    skipResetGuard: true,
    noDownload: false,
    params: {},
    movieUrl: () => "https://web.nxsha.app",
    tvUrl: () => "https://web.nxsha.app",
  },
  {
    // Last resort: the provider's own player. embedwave.cc only wraps this
    // iframe and no longer forwards any query parameter, so the promo banner,
    // the download button and the provider's inner sandbox are switched off
    // here instead (docs/EMBEDWAVE_NXHSA_PLAN.md, Phase A).
    id: "embedwave",
    group: "foreign",
    label: "EmbedWave (web)",
    tag: null,
    note: "Provider player",
    supportsProgress: true,
    progressViaFrames: true,
    noSandbox: true,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) =>
      `https://web.nxsha.app/embed/movie/${id}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1`,
    tvUrl: (id, season, ep) =>
      `https://web.nxsha.app/embed/tv/${id}/${season}/${ep}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1`,
  },
  {
    id: "hianime",
    group: "anime",
    label: "HiAnime",
    tag: "ANIME",
    note: null,
    supportsProgress: true,
    async: true,
    params: {},
    movieUrl: (_id) => "https://hianime.fm",
    tvUrl: (_id, _season, _ep) => "https://hianime.fm",
  },
  ...ARABIC_SOURCES,
];

// Sources known to fullscreen through the native Fullscreen API. The app now
// owns fullscreen for every source (src/ipc/fullscreenBridge.js routes a
// guest's request to the host, which fullscreens the player wrapper), so this
// list only records which providers would otherwise take the whole window.
export const NEEDS_INTERCEPT = [
  "bingeapi",
  "vidsrc",
  "vidsrcpk",
  "vidlink",
  "vixsrc",
  "vidfast",
  "devideosrc",
  "frembed",
  "nontongo",
  "twoembed",
  "autoembed",
  "embedwaveNative",
  "embedwave",
  ...ARABIC_SOURCES.map((source) => source.id),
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
  // Optional: name of the provider server the user picked for this title
  preferredServer = null,
  // Optional: preferred audio track language (ISO 639-1), for the providers
  // that expose more than one. The app passes TMDB's original_language.
  audioLang = null,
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

  // Audio track language: only meaningful where the provider exposes several.
  if (audioLang && src.audioLangParam) {
    url.searchParams.set(src.audioLangParam, audioLang);
  }

  // Multi-server providers: try the server the user picked for this title first.
  if (preferredServer && src.serversParam) {
    const servers = serversParamFor(src.id, preferredServer);
    if (servers) url.searchParams.set(src.serversParam, servers);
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
 * @param {object} [extraParams]
 * @param {number|string|null} [malId] MyAnimeList id, for sources whose anime
 *   route is keyed by MAL (VidLink)
 * @returns {string|null} null if the source has no anime route or id is missing
 */
export const getAnimeSourceUrl = (
  sourceId,
  anilistId,
  episode,
  dubMode = "sub",
  extraParams = {},
  malId = null,
) => {
  const src = PLAYER_SOURCES.find((s) => s.id === sourceId);
  if (!src?.animeUrl || !episode) return null;
  const id = src.animeId === "mal" ? malId : anilistId;
  if (!id) return null;
  const url = new URL(
    src.animeUrl(id, episode, dubMode === "dub" ? "dub" : "sub", malId),
  );
  Object.entries(src.params || {}).forEach(([k, v]) =>
    url.searchParams.set(k, v),
  );
  Object.entries(extraParams).forEach(([k, v]) => {
    if (v != null) url.searchParams.set(k, v);
  });
  return url.toString();
};

// ── Host failover ───────────────────────────────────────────────────────────
// Some providers answer from a byte-identical mirror when the primary host is
// unreachable. The source keeps one id; only the origin of the embed URL moves.

const strictSource = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId) ?? null;

/** Alternative origins for a source, in the order they should be tried. */
export const sourceAltHosts = (sourceId) => [
  ...(strictSource(sourceId)?.altHosts ?? []),
];

/** Every origin a source can be loaded from, primary first. */
export const sourceHosts = (sourceId) => {
  const src = strictSource(sourceId);
  if (!src) return [];
  let primary = null;
  try {
    primary = new URL(src.movieUrl("1")).origin;
  } catch {
    primary = null;
  }
  return [primary, ...sourceAltHosts(sourceId)].filter(Boolean);
};

/** The same URL on another origin. */
export const urlWithHost = (url, host) => {
  try {
    const parsed = new URL(url);
    const next = new URL(host);
    parsed.protocol = next.protocol;
    parsed.host = next.host;
    return parsed.toString();
  } catch {
    return url;
  }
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

// Provider documents a postMessage command API (e.g. BingeAPI `seek`)
export const sourceSupportsSeekCommands = (sourceId) =>
  flag(sourceId, "seekCommands");

// Source can be asked for a specific audio track language
export const sourceSupportsAudioLang = (sourceId) =>
  !!findSource(sourceId)?.audioLangParam;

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

// ── Grouping / failover helpers ──────────────────────────────────────────────

export const sourceGroup = (sourceId) =>
  findSource(sourceId)?.group ?? "foreign";

// Which main-process resolver a source uses ("arabic" | "embedwave" | null)
export const sourceResolver = (sourceId) =>
  findSource(sourceId)?.resolver ?? null;

// Source is resolved in the main process and played in the app's own player
// (Arabic tier, and the native EmbedWave resolver)
export const sourceIsTitleResolved = (sourceId) => {
  const resolver = sourceResolver(sourceId);
  return resolver === "arabic" || resolver === "embedwave";
};

// Stream cannot be handed to the download manager (direct MP4/HLS with
// per-source headers; the m3u8 interceptor never sees it)
export const sourceNoDownload = (sourceId) => flag(sourceId, "noDownload");

// Provider has no separate subtitle tracks (Arabic is burned in / dubbed)
export const sourceNoSubtitles = (sourceId) => flag(sourceId, "noSubtitles");

// Source is switched off in the picker (nothing can be resolved from it today)
export const sourceIsDisabled = (sourceId) =>
  !!strictSource(sourceId)?.disabled || remoteDisabled.has(sourceId);

/**
 * Sources grouped for the picker, in SOURCE_GROUPS order.
 * @param {{movieOnly?: boolean}} [options] movieOnly: hide series-only-unusable
 *   sources (i.e. keep only sources that can play the given type)
 */
export const getGroupedSources = ({ type = "movie" } = {}) =>
  SOURCE_GROUPS.map((group) => ({
    ...group,
    sources: PLAYER_SOURCES.filter(
      (source) =>
        source.group === group.id &&
        !(type === "tv" && source.movieOnly) &&
        !remoteDisabled.has(source.id),
    ),
  })).filter((group) => group.sources.length > 0);

/**
 * Next source to try after `currentId` failed: the rest of the current group
 * first, then the following groups in picker order. It never wraps around, so
 * a failover chain always terminates.
 * @param {string} currentId
 * @param {{type?: "movie"|"tv", isAnime?: boolean}} [options] isAnime=false
 *   skips the anime-only group, which cannot serve a non-anime title.
 */
export const getNextSourceId = (currentId, { type = "movie", isAnime } = {}) => {
  const usable = PLAYER_SOURCES.filter(
    (source) => !(type === "tv" && source.movieOnly) && !sourceIsDisabled(source.id),
  );
  const known = PLAYER_SOURCES.some((source) => source.id === currentId);
  const startIndex = known
    ? SOURCE_GROUPS.findIndex((group) => group.id === sourceGroup(currentId))
    : 0;

  for (let i = startIndex; i < SOURCE_GROUPS.length; i++) {
    const group = SOURCE_GROUPS[i];
    if (isAnime === false && group.id === "anime" && i !== startIndex) continue;
    const inGroup = usable.filter((source) => source.group === group.id);
    if (!inGroup.length) continue;
    const index = inGroup.findIndex((source) => source.id === currentId);
    const rest = i === startIndex && index >= 0 ? inGroup.slice(index + 1) : inGroup;
    if (rest.length) return rest[0].id;
  }
  return null;
};
