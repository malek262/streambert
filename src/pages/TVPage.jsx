import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useCallback,
  memo,
} from "react";
import { useTranslation, Trans } from "react-i18next";
import i18n from "../i18n";
import {
  EPISODE_GROUP_IDS,
  applyEpisodeMapping,
  buildEpisodeGroupMap,
} from "../utils/episodeMappings";
import {
  tmdbFetch,
  imgUrl,
  PLAYER_SOURCES,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceNoSandbox,
  sourceIsAsync,
  sourceSupportsAnime,
  sourceIsAnimeCapable,
  sourceIsMovieOnly,
  getAnimeSourceUrl,
  fetchAnilistData,
  fetchEpisodeGroup,
  buildAnilistSeasons,
  cleanAnilistDescription,
  isAnimeContent,
  ANIME_DEFAULT_SOURCE,
  NON_ANIME_DEFAULT_SOURCE,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  sourceIsTitleResolved,
  sourceResolver,
  sourceNoDownload,
  getGroupedSources,
  sourceIsDisabled,
  sourceAltHosts,
  urlWithHost,
} from "../utils/api";
import {
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  PlayIcon,
  TVIcon,
  DownloadIcon,
  WatchedIcon,
  EyeIcon,
  MoreIcon,
  TrailerIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  SubtitlesIcon,
} from "../components/Icons";
import PlayerSubtitleOverlay from "../components/PlayerSubtitleOverlay";
import PlayerSubtitleMenu from "../components/PlayerSubtitleMenu";
import useAppSubtitles from "../utils/useAppSubtitles";
import DownloadModal from "../components/DownloadModal";
import SeasonDownloadModal from "../components/SeasonDownloadModal";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import { useBlockedStats } from "../utils/useBlockedStats";
import {
  PrimaryRating,
  RatingChips,
  primaryRatingSource,
} from "../components/RatingsPanel";
import "../styles/detail.css";
import { useMediaRatings } from "../utils/mdblist";
import { storage, STORAGE_KEYS } from "../utils/storage";
import {
  isSourceUnavailable,
  recordSourceFailure,
  recordSourceSuccess,
} from "../utils/sourceHealth";
import { useAutoplay } from "../utils/useAutoplay";
import { heroEpisode, seasonSummary } from "../utils/seriesHero.mjs";
import { fetchAniSkipTimings } from "../utils/aniSkip";
import {
  fetchTVRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastSection from "../components/CastSection";
import SimilarSection from "../components/SimilarSection";
import ImdbFacts from "../components/ImdbFacts";
import BrandRow from "../components/BrandRow";
import DetailBackdrop from "../components/DetailBackdrop";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceId } from "../utils/useSourceId";
import usePlayerSeek from "../utils/usePlayerSeek";
import { SKIP_CONTROLS_JS, REMOVE_SKIP_CONTROLS_JS } from "../utils/skipControls";
import {
  getPreferredServer,
  setPreferredServer,
  getPreferredSelection,
  setPreferredSelection,
  clearPreferredSelection,
} from "../utils/sourceServerStore";
import { usePlayerEvents } from "../utils/playerEvents";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import HiAnimeLoader from "../components/HiAnimeLoader";
import ArabicSourceLoader from "../components/ArabicSourceLoader";
import ArabicSourcePicker from "../components/ArabicSourcePicker";
import EmbedwaveSourcePicker from "../components/EmbedwaveSourcePicker";
import EmbedwaveLoader from "../components/EmbedwaveLoader";
import PlayerServerStatus from "../components/PlayerServerStatus";
import { sourceSummary } from "../utils/embedwaveFormat.mjs";
import { playerPageOptions } from "../utils/playerPageOptions.mjs";
import {
  createAutoRequestId,
  guestLoadCounts,
  isLocalPlaybackUrl,
  parseQualitySignal,
  samePlaybackLocation,
} from "../utils/embedwaveSelection.mjs";
import { resolveSourceFlow, resolveWebviewStream } from "../utils/arabicSourceFlow";

// ── Partial-circle progress icon (cached per pct tier) ───────────────────────
// Uses a single SVG arc. Three instances (25/50/75)
function _makePartialCircle(pct) {
  const r = 5;
  const cx = 7;
  const cy = 7;
  const angle = (pct / 100) * 2 * Math.PI - Math.PI / 2;
  const x = cx + r * Math.cos(angle);
  const y = cy + r * Math.sin(angle);
  const large = pct > 50 ? 1 : 0;
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      style={{
        display: "inline-block",
        verticalAlign: "middle",
        marginRight: 4,
        flexShrink: 0,
      }}
    >
      {/* Background ring */}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity="0.25"
      />
      {/* Filled arc */}
      <path
        d={`M ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x.toFixed(3)} ${y.toFixed(3)} L ${cx} ${cy} Z`}
        fill="currentColor"
        opacity="0.9"
      />
    </svg>
  );
}
const _CIRCLE_25 = _makePartialCircle(25);
const _CIRCLE_50 = _makePartialCircle(50);
const _CIRCLE_75 = _makePartialCircle(75);
const _CIRCLE_MAP = { 25: _CIRCLE_25, 50: _CIRCLE_50, 75: _CIRCLE_75 };
function PartialCircleIcon({ pct }) {
  return _CIRCLE_MAP[pct] ?? null;
}

// Generic context menu (used for both episode and season actions)
function ContextMenu({
  x,
  y,
  isWatched,
  hasProgress,
  watchedLabel,
  unwatchedLabel,
  onMarkWatched,
  onMarkUnwatched,
  onMarkNotStarted,
  onPlay,
  onDownload,
  onClose,
}) {
  const { t } = useTranslation();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const close = () => onCloseRef.current();
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, []);
  return (
    <div
      className="context-menu"
      style={{ top: y, left: x }}
      onClick={(e) => e.stopPropagation()}
    >
      {onPlay && (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onPlay();
            onCloseRef.current();
          }}
        >
          ▶ {t("tv.contextMenu.play", { defaultValue: "Play" })}
        </button>
      )}
      {onDownload && (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onDownload();
            onCloseRef.current();
          }}
        >
          ↓ {t("tv.contextMenu.download", { defaultValue: "Download" })}
        </button>
      )}
      {isWatched ? (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkUnwatched();
            onCloseRef.current();
          }}
        >
          ↩ {unwatchedLabel}
        </button>
      ) : (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkWatched();
            onCloseRef.current();
          }}
        >
          ✓ {watchedLabel}
        </button>
      )}
      {onMarkNotStarted && !isWatched && hasProgress && (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkNotStarted();
            onCloseRef.current();
          }}
        >
          ⊘ {t("tv.contextMenu.markNotStarted")}
        </button>
      )}
    </div>
  );
}

// Expandable episode description
function EpisodeDesc({ overview, episodeName }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!overview) return <div className="episode-desc" />;

  return (
    <>
      {/* Clamped to two lines on every card: the full text is in the hover
          tooltip and in the popup the description itself opens. */}
      <div
        className="episode-desc"
        title={overview}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {overview}
      </div>

      {open && (
        <div
          className="ep-desc-overlay"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="ep-desc-popup" onClick={(e) => e.stopPropagation()}>
            {episodeName && <div className="ep-desc-popup-title">{episodeName}</div>}
            <p className="ep-desc-popup-text">{overview}</p>
            <button className="ep-desc-popup-close" onClick={() => setOpen(false)}>
              {t("common.close")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// ── Release-date helpers ─────────────────────────────────────────────────────
// Parses "YYYY-MM-DD" as LOCAL midnight (new Date("YYYY-MM-DD") would be UTC
// midnight and shift the release day depending on the user's timezone).
function parseAirDate(airDate) {
  if (!airDate) return null;
  const [y, m, d] = String(airDate).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

// Recompute on every call so the value never goes stale when the app stays
// open past midnight.
function startOfToday() {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
}

// True only if the air date lies strictly in the future. Episodes without a
// known air date are treated as released.
function isUnreleased(airDate) {
  const target = parseAirDate(airDate);
  return !!target && target > startOfToday();
}

function getDaysUntilRelease(airDate) {
  const target = parseAirDate(airDate);
  if (!target) return "";
  const days = Math.round((target - startOfToday()) / 86400000);
  if (days <= 0) return i18n.t("tv.episodes.releasingToday");
  return i18n.t("tv.episodes.daysLeft", { count: days });
}

// An episode counts as watched once this share of its runtime has played.
const WATCHED_PERCENT = 95;

export default function TVPage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  onNotify,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onEpisodeChange,
  onSelect,
  onOpenCategory,
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(null);
  const [seasonData, setSeasonData] = useState(null);
  const [failedSeasons, setFailedSeasons] = useState(() => new Set()); // season numbers which give 404 on TMDB
  const [selectedSeason, setSelectedSeason] = useState(() =>
    item.season != null ? Number(item.season) : 1,
  );
  const [selectedEp, setSelectedEp] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [showSeasonDownload, setShowSeasonDownload] = useState(false);
  // Episode a card action asked to download: { season, episode }.
  const [dlTarget, setDlTarget] = useState(null);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const credits = useCredits("tv", item.id, apiKey);
  const [m3u8Url, setM3u8Url] = useState(null);
  // The headers the resolved stream needs; a download without them is refused.
  const streamHeadersRef = useRef({ url: null, headers: {} });
  // The servers one FaselHD page offers, and the one being tried.
  const webviewServersRef = useRef([]);
  const webviewServerRef = useRef(0);
  const webviewRetriedRef = useRef(false);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(
    () => storage.get("playerSource") || NON_ANIME_DEFAULT_SOURCE,
  );
  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [subMenuPos, setSubMenuPos] = useState(null);
  const subBtnRef = useRef(null);
  // Derived from playerSource, computed once per render instead of 5-6× inline
  const isAsync = useMemo(() => sourceIsAsync(playerSource), [playerSource]);
  const supportsProgress = useMemo(
    () => sourceSupportsProgress(playerSource),
    [playerSource],
  );
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  // Providers with a documented postMessage API (BingeAPI, VidLink, VixSrc)
  // The provider reports which of its servers is playing; remembering it per
  // title makes the next episode open on the same server.
  const mediaKeyForServer = `tv_${item.id}`;
  const handleServerChange = useCallback(
    (name) => setPreferredServer(playerSource, mediaKeyForServer, name),
    [playerSource, mediaKeyForServer],
  );
  const readPlayerEvents = usePlayerEvents(playerSource, playing, {
    onServerChange: handleServerChange,
  });
  const preferredServer = getPreferredServer(playerSource, mediaKeyForServer);

  // A source can disappear between releases (e.g. a dead provider domain):
  // fall back to the default instead of rendering an empty player.
  useEffect(() => {
    const src = PLAYER_SOURCES.find((s) => s.id === playerSource);
    // Unknown or switched-off sources fall back to the default one
    if (src && !src.disabled) return;
    setPlayerSource(NON_ANIME_DEFAULT_SOURCE);
    storage.set("playerSource", NON_ANIME_DEFAULT_SOURCE);
  }, [playerSource]);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  // async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // A provider mirror used because the primary host failed its health check
  const [hostOverride, setHostOverride] = useState(null);
  // The provider's host failed its health check: nothing is loaded
  const [unhealthyHost, setUnhealthyHost] = useState(false);
  // Title-resolved sources: disambiguation candidates + the title actually matched
  const [sourcePicker, setSourcePicker] = useState(null);
  const [matchedSource, setMatchedSource] = useState(null);
  const [pickNonce, setPickNonce] = useState(0);
  const pickedCandidateRef = useRef(null);
  const pendingWebviewHookRef = useRef(false);
  const expiredRetriesRef = useRef(0);
  // Native EmbedWave: the provider catalog as it fills in, and its picker
  const [embedwaveProviders, setEmbedwaveProviders] = useState([]);
  const [embedwavePickerOpen, setEmbedwavePickerOpen] = useState(false);
  const [embedwaveLoading, setEmbedwaveLoading] = useState(false);
  // The verified server and file that are playing right now. A pick only
  // becomes `embedwaveCurrent` after the main process verified it; until then
  // it is `embedwavePending` and the picker must not mark it as playing.
  const [embedwaveCurrent, setEmbedwaveCurrent] = useState(null);
  const [embedwavePending, setEmbedwavePending] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  // Bumped whenever the series/episode/source changes or a new resolve starts.
  // Async IPC answers captured under an older epoch are ignored.
  const resolveEpochRef = useRef(0);
  const playingRef = useRef(false);
  playingRef.current = playing;
  // Scopes auto-sweep progress to one request and quality signals to the
  // qualities array returned for the stream that is playing.
  const embedwaveRequestIdRef = useRef(null);
  const embedwaveQualitiesRef = useRef(null);

  // Clears everything a resolved stream left behind (used on failover / re-pick)
  const resetPlayerState = useCallback(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setSourcePicker(null);
    setMatchedSource(null);
    pendingWebviewHookRef.current = false;
  }, []);
  const [anilistData, setAnilistData] = useState(null);
  const [anilistSeasons, setAnilistSeasons] = useState(null); // [{seasonNum, title, episodes, year}]
  const [anilistLoading, setAnilistLoading] = useState(false);
  const [episodeGroupData, setEpisodeGroupData] = useState(null); // Raw TMDB episode group response
  const [episodeGroupMap, setEpisodeGroupMap] = useState(null); // Map built from TMDB episode group
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "tv", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null);
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window
  const [menuPos, setMenuPos] = useState(null);
  // AniSkip
  const [skipTimings, setSkipTimings] = useState(null); // { intro?, outro? }
  const [skipPrompt, setSkipPrompt] = useState(null); // "intro" | "outro" | null
  const [introSkipMode] = useState(
    () => storage.get(STORAGE_KEYS.INTRO_SKIP_MODE) || "off",
  );
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const webviewRef = useRef(null);
  // The app's own subtitle layer: search, load, sync, and the switch that
  // turns the provider's captions off.
  const appSubs = useAppSubtitles({
    playing,
    webviewRef,
    pipWebContentsIdRef,
    pipOpen,
    tmdbId: item.id,
    mediaType: "tv",
    season: selectedSeason,
    episode: selectedEp?.episode_number ?? null,
    // Subtitles made for the release that is on screen sort first.
    playingRelease: embedwaveCurrent?.release || "",
  });
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  const watchedRef = useRef(watched);
  watchedRef.current = watched;

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(() => isAnimeContent(item, details), [item.id, details]);

  const [epMenu, setEpMenu] = useState(null); // { x, y, pk }

  // Blocked request stats, reset key includes season+episode so counter resets on each ep
  const blockedResetKey = `${item.id}_s${selectedSeason}_e${selectedEp?.episode_number ?? 0}`;
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(blockedResetKey);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);
  const [seasonMenu, setSeasonMenu] = useState(null); // { x, y, seasonNum }

  // Report the currently selected episode up to App.jsx for Discord RPC
  useEffect(() => {
    if (!onEpisodeChange) return;
    if (!selectedEp) {
      onEpisodeChange(null);
      return;
    }
    onEpisodeChange({
      season: selectedSeason,
      episode: selectedEp.episode_number,
      episodeName: selectedEp.name || null,
    });
  }, [onEpisodeChange, selectedSeason, selectedEp?.episode_number]);

  const resetAutoplayRef = useRef(() => {});
  const triggerAutoplayRef = useRef(() => {});
  const setCountdownStartedRef = useRef(() => {});
  const localCountdownStartedRef = useRef(false);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(() => storage.get("watchedThreshold") ?? 20);
  const autoMarkedRef = useRef(false);
  const lastKnownTimeRef = useRef(0);
  const durationRef = useRef(0); // tracked for AniSkip progress bar markers
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    // Videos and images ride along with the details, so the trailer button and
    // the backdrop are ready with the first response.
    tmdbFetch(`/tv/${item.id}?append_to_response=videos,images`, apiKey)
      .then((d) => {
        if (!mounted) return;
        setDetails(d);
        // Only fall back when no specific season was requested
        if (item.season == null) {
          const validSeasons = (d.seasons || []).filter((s) => s.season_number > 0);
          // Find the lowest season that isn't fully watched
          const incomplete = validSeasons.find((s) => {
            const count = s.episode_count || 0;
            if (!count) return false;
            for (let i = 1; i <= count; i++) {
              if (!watchedRef.current?.[`tv_${item.id}_s${s.season_number}e${i}`])
                return true;
            }
            return false;
          });
          const target = incomplete || validSeasons[0] || d.seasons?.[0];
          if (target) setSelectedSeason(target.season_number);
        }
      })
      .catch(() => {
        if (mounted) setDetails(item);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  // ── Fetch episode group mapping if this show has one ─────────────────────
  useEffect(() => {
    const groupId = EPISODE_GROUP_IDS[Number(item.id)];
    if (!groupId || !apiKey) {
      setEpisodeGroupData(null);
      setEpisodeGroupMap(null);
      return;
    }
    let mounted = true;
    fetchEpisodeGroup(groupId, apiKey)
      .then((data) => {
        if (!mounted) return;
        setEpisodeGroupData(data);
        setEpisodeGroupMap(buildEpisodeGroupMap(data));
      })
      .catch(() => {
        if (mounted) {
          setEpisodeGroupData(null);
          setEpisodeGroupMap(null);
        }
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  // Trailer key from the appended videos, preferring an official trailer.
  useEffect(() => {
    const videos = details?.videos?.results;
    if (!Array.isArray(videos)) return;
    const youtube = videos.filter((video) => video.site === "YouTube" && video.key);
    const trailer =
      youtube.find((video) => video.type === "Trailer" && video.official) ||
      youtube.find((video) => video.type === "Trailer") ||
      youtube[0];
    setTrailerKey(trailer ? trailer.key : null);
  }, [details]);

  // The separate call only covers the case where the details request failed and
  // the page fell back to `item`.
  useEffect(() => {
    if (!details || details.videos) return undefined;
    let mounted = true;
    tmdbFetch(`/tv/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details, item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    fetchTVRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  useEffect(() => {
    if (!apiKey || !item.id) return;
    // Episode group data already contains all episodes -> no TMDB season fetch
    if (episodeGroupData) {
      setSelectedEp(null);
      setPlaying(false);
      setSeasonData(null);
      setLoadingSeason(false);
      return;
    }
    setLoadingSeason(true);
    setSelectedEp(null);
    setPlaying(false);
    setSeasonData(null); // clear stale episodes immediately
    // AniList virtual seasons on a single-season show: always fetch TMDB S1.
    const tmdbSeasonToFetch =
      isAnime && anilistSeasons?.length > 0 && tmdbSeasons.length <= 1
        ? 1
        : selectedSeason;
    let mounted = true;
    tmdbFetch(`/tv/${item.id}/season/${tmdbSeasonToFetch}`, apiKey)
      .then((d) => {
        if (mounted) setSeasonData(d);
      })
      .catch(() => {
        if (mounted) {
          setSeasonData(null);
          // Record this season as unavailable (e.g. TMDB has no episode data for it)
          if (selectedSeason === 0) {
            setFailedSeasons((prev) => new Set([...prev, selectedSeason]));
          }
        }
      })
      .finally(() => {
        if (mounted) setLoadingSeason(false);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, selectedSeason, apiKey, anilistSeasons]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the series, episode, or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    setShowSubMenu(false);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setSourcePicker(null);
    setMatchedSource(null);
    pickedCandidateRef.current = null;
    pendingWebviewHookRef.current = false;
    expiredRetriesRef.current = 0;
    resolveEpochRef.current += 1;
    embedwaveRequestIdRef.current = null;
    embedwaveQualitiesRef.current = null;
    setEmbedwaveCurrent(null);
    setEmbedwavePending(null);
    setEmbedwavePickerOpen(false);
    setWebviewLoading(true); // instantly blank the player on every source/episode switch
  }, [item.id, selectedEp?.episode_number, selectedSeason, playerSource, dubMode]);

  // Fetch AniList metadata + auto-set anime source
  useEffect(() => {
    let mounted = true;
    setAnilistData(null);
    setAnilistSeasons(null);
    if (isAnime) {
      setAnilistLoading(true);
      fetchAnilistData(item.name || item.title, "ANIME", item.id)
        .then((data) => {
          if (!mounted) return;
          if (data) {
            setAnilistData(data);
            const seasons = buildAnilistSeasons(data);
            if (seasons?.length) setAnilistSeasons(seasons);
          }
          if (mounted) setAnilistLoading(false);
        })
        .catch(() => {
          if (mounted) setAnilistLoading(false);
        });
      // Switch to anime source if current source is not an anime source
      // (anime-only tagged sources and anime-capable ones like Vidnest are fine)
      // Title-resolved sources stay: they serve anime with Arabic subs too.
      if (!sourceIsAnimeCapable(playerSource) && !sourceIsTitleResolved(playerSource)) {
        const saved = storage.get("playerSource");
        setPlayerSource(sourceIsAnimeCapable(saved) ? saved : ANIME_DEFAULT_SOURCE);
      }
    } else {
      setAnilistLoading(false);
      // Switch back to non-anime source if current source is anime-only
      const currentSrc = PLAYER_SOURCES.find((s) => s.id === playerSource);
      if (currentSrc?.tag) {
        const saved = storage.get("playerSource");
        const savedSrc = PLAYER_SOURCES.find((s) => s.id === saved);
        setPlayerSource(!savedSrc?.tag ? saved : NON_ANIME_DEFAULT_SOURCE);
      }
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime]);

  // Movie-only sources (e.g. KinoHub) can't play series -> fall back to the
  // default source for this page (the saved choice is kept for the movie page)
  useEffect(() => {
    if (sourceIsMovieOnly(playerSource)) {
      setPlayerSource(NON_ANIME_DEFAULT_SOURCE);
    }
  }, [playerSource]);

  // Resolve an async source: HiAnime, or a title-resolved provider (Arabic
  // tier, or the native EmbedWave resolver)
  useEffect(() => {
    if (!playing || !selectedEp) return;
    const epNum = selectedEp.episode_number;
    const isTitleResolved = sourceIsTitleResolved(playerSource);
    const isEmbedwave = sourceResolver(playerSource) === "embedwave";

    if (!isAsync) return;
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    const epoch = resolveEpochRef.current + 1;
    resolveEpochRef.current = epoch;
    const requestId = isEmbedwave ? createAutoRequestId() : null;
    if (requestId) embedwaveRequestIdRef.current = requestId;
    const isCurrent = () => resolveEpochRef.current === epoch && playingRef.current;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    setSourcePicker(null);
    if (isEmbedwave) {
      embedwaveQualitiesRef.current = null;
      setEmbedwaveProviders([]);
      setEmbedwaveLoading(true);
      setEmbedwaveCurrent(null);
      setEmbedwavePending(null);
    }
    const progressKey = `tv_${item.id}_s${selectedSeason}e${epNum}`;
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;

    const stillCurrent = () => mounted && resolveEpochRef.current === epoch;

    // A resolver error is a diagnosis, never a reason to open another server
    // behind the user's back: they see what went wrong and pick themselves.
    const fail = (message) => {
      if (!stillCurrent()) return;
      setResolveError(message || t("tv.errors.notFoundOnSource"));
    };

    const run = async () => {
      try {
        if (isTitleResolved) {
          const res = await resolveSourceFlow(
            isEmbedwave
              ? {
                  sourceId: playerSource,
                  mode: "auto",
                  type: "tv",
                  tmdbId: item.id,
                  season: selectedSeason,
                  episode: epNum,
                  audioLang: originalAudioLang || "original",
                  pin: getPreferredSelection(playerSource, mediaKeyForServer),
                  requestId,
                }
              : {
                  sourceId: playerSource,
                  type: "tv",
                  title,
                  originalTitle: d.original_name || null,
                  year: year || null,
                  season: selectedSeason,
                  episode: epNum,
                  candidate: pickedCandidateRef.current,
                  // The site's own name for this show is fetched from TMDB in
                  // the flow; the key never leaves the renderer.
                  tmdbId: item.id,
                  apiKey,
                },
            { startTime, isCurrent },
          );
          if (!stillCurrent()) return;
          if (res.providers) {
            setEmbedwaveProviders(res.providers);
            setEmbedwaveLoading(false);
          }
          if (isEmbedwave) {
            embedwaveQualitiesRef.current = Array.isArray(res.qualities)
              ? res.qualities
              : null;
            setEmbedwaveCurrent(
              res.ok && res.provider
                ? {
                    providerId: res.provider,
                    providerName: res.providerName || res.provider,
                    sourceUrl: res.source?.url || null,
                    sourceLabel: sourceSummary(res.source) || res.source?.label || null,
                    release: res.source?.label || "",
                  }
                : null,
            );
          }
          if (res.needsPicker) {
            setSourcePicker(res.candidates);
            return;
          }
          if (!res.ok) {
            fail(res.error);
            return;
          }
          pickedCandidateRef.current = null;
          setMatchedSource(
            res.matched ? { ...res.matched, source: playerSource } : null,
          );
          if (res.kind === "webview") {
            // FaselHD: load its obfuscated player page, then read the JW config
            pendingWebviewHookRef.current = true;
            webviewServersRef.current = res.servers?.length ? res.servers : [res.url];
            webviewServerRef.current = 0;
            webviewRetriedRef.current = false;
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
            return;
          }
          resolvedPlayerUrlRef.current = res.playerUrl;
          setResolvedPlayerUrl(res.playerUrl);
          if (res.streamUrl) {
            streamHeadersRef.current = {
              url: res.streamUrl,
              headers: res.headers || {},
              followRedirects: res.followRedirects !== false,
            };
            setM3u8Url(res.streamUrl);
          }
          return;
        }

        const res = await window.electron.resolveHiAnime({
          title,
          seasonNumber: selectedSeason,
          episodeNumber: epNum,
          translationType: dubMode,
        });
        if (!stillCurrent()) return;
        if (res?.ok && res.url) {
          if (res.isDirectMp4 !== undefined) {
            const player = await window.electron.setPlayerVideo({
              url: res.url,
              referer: res.referer || "https://hianime.fm/",
              subtitle: res.subtitle || null,
              subtitles: res.subtitles || null,
              startTime,
              ...playerPageOptions(),
            });
            if (!stillCurrent()) return;
            if (!player?.playerUrl) {
              fail(player?.error || "Failed to start local player");
              return;
            }
            resolvedPlayerUrlRef.current = player.playerUrl;
            setResolvedPlayerUrl(player.playerUrl);
            // Also expose raw url so download button can use it
            streamHeadersRef.current = {
              url: res.url,
              headers: res.referer ? { Referer: res.referer } : {},
            };
            setM3u8Url(res.url);
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          fail(res?.error || t("tv.errors.episodeNotFound"));
        }
      } catch (e) {
        if (stillCurrent()) {
          setResolveError(e?.message || t("tv.errors.generic"));
        }
      } finally {
        if (stillCurrent()) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      }
    };

    run();
    return () => {
      mounted = false;
      if (requestId && embedwaveRequestIdRef.current === requestId) {
        embedwaveRequestIdRef.current = null;
      }
    };
  }, [playing, selectedEp, playerSource, selectedSeason, dubMode, pickNonce]);

  // The native EmbedWave resolver paints its provider list as answers arrive
  useEffect(() => {
    if (!playing || sourceResolver(playerSource) !== "embedwave") return;
    const off = window.electron?.onEmbedwaveProgress?.((entry) => {
      if (!entry) return;
      if (entry.requestId !== embedwaveRequestIdRef.current) return;
      if (entry.type === "providers") {
        setEmbedwaveProviders(entry.providers || []);
        return;
      }
      const provider = entry.provider;
      if (!provider?.id) return;
      setEmbedwaveProviders((prev) => {
        const next = prev.some((item) => item.id === provider.id)
          ? prev.map((item) => (item.id === provider.id ? provider : item))
          : [...prev, provider];
        return next;
      });
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, [playing, playerSource, selectedSeason, selectedEp?.episode_number]);

  // Stream tokens expire (24 h / ~6 h / IP-bound): when the origin starts
  // rejecting the media request, resolve again instead of leaving a dead player.
  useEffect(() => {
    if (!playing || !sourceIsTitleResolved(playerSource)) return;
    // Native EmbedWave owns a local player that already offers a retry, and the
    // viewer can pick another server. Silently re-sweeping here would switch
    // streams behind their back, so only the Arabic flow refreshes itself.
    if (sourceResolver(playerSource) === "embedwave") return;
    const off = window.electron?.onArabicStreamExpired?.(() => {
      if (expiredRetriesRef.current >= 2) return;
      expiredRetriesRef.current += 1;
      resolvedPlayerUrlRef.current = null;
      setResolvedPlayerUrl(null);
      resolvingUrlRef.current = false;
      setResolvingUrl(false);
      setResolveError(null);
      setPickNonce((n) => n + 1);
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, [playing, playerSource]);

  // FaselHD: read the JW Player config out of the loaded player page and hand
  // the stream to the app's own player. If the config cannot be read the
  // provider's own player simply stays on screen.
  useEffect(() => {
    if (!playing || !selectedEp || !pendingWebviewHookRef.current) return;
    const wv = webviewRef.current;
    if (!wv) return;
    let cancelled = false;
    const progressKey = `tv_${item.id}_s${selectedSeason}e${selectedEp.episode_number}`;
    const timer = setTimeout(async () => {
      const res = await resolveWebviewStream(wv, {
        startTime: storage.get("dlTime_" + progressKey) || 0,
      });
      if (cancelled) return;
      pendingWebviewHookRef.current = false;
      if (res.ok) {
        resolvedPlayerUrlRef.current = res.playerUrl;
        setResolvedPlayerUrl(res.playerUrl);
        if (res.streamUrl) {
          streamHeadersRef.current = {
            url: res.streamUrl,
            headers: res.headers || {},
            followRedirects: res.followRedirects !== false,
          };
          setM3u8Url(res.streamUrl);
        }
        return;
      }
      // An expired token usually means the page came from the site's cache:
      // one fresh resolve replaces it. Only then does the next server take over.
      if (res.error === "token-expired" && !webviewRetriedRef.current) {
        webviewRetriedRef.current = true;
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPickNonce((n) => n + 1);
        return;
      }
      // This server cannot play (its token expired, or it has no readable
      // config): the page's next server takes over.
      const next = webviewServersRef.current[webviewServerRef.current + 1];
      if (next) {
        webviewServerRef.current += 1;
        pendingWebviewHookRef.current = true;
        resolvedPlayerUrlRef.current = next;
        setResolvedPlayerUrl(next);
        return;
      }
      setResolveError(
        res.error === "token-expired"
          ? t("tv.errors.tokenExpired")
          : t("tv.errors.webviewNoStream"),
      );
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [playing, selectedEp, resolvedPlayerUrl, playerSource, selectedSeason]);

  // The user picked one of the ambiguous titles: resolve again from that item
  const handlePickCandidate = useCallback((candidate) => {
    pickedCandidateRef.current = candidate;
    setSourcePicker(null);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setPickNonce((n) => n + 1);
  }, []);

  // Providers that expose several audio tracks open on the title's original
  // language, so a Korean drama does not start on an English dub.
  const originalAudioLang = (details || item).original_language || null;

  // ── Native EmbedWave: server picker ────────────────────────────────────────
  const embedwaveArgs = useCallback(
    (extra = {}) => ({
      sourceId: playerSource,
      type: "tv",
      tmdbId: item.id,
      season: selectedSeason,
      episode: selectedEp?.episode_number,
      audioLang: originalAudioLang || "original",
      ...extra,
    }),
    [
      playerSource,
      item.id,
      selectedSeason,
      selectedEp?.episode_number,
      originalAudioLang,
    ],
  );

  const handleOpenEmbedwavePicker = useCallback(async () => {
    setShowSourceMenu(false);
    setEmbedwavePickerOpen(true);
    if (embedwaveProviders.length) return;
    const epoch = resolveEpochRef.current;
    setEmbedwaveLoading(true);
    try {
      const res = await window.electron?.resolveEmbedwaveSource?.(
        embedwaveArgs({ mode: "providers" }),
      );
      if (res?.ok && resolveEpochRef.current === epoch) {
        setEmbedwaveProviders(res.providers || []);
      }
    } catch {
      // the picker shows the empty state
    } finally {
      if (resolveEpochRef.current === epoch) setEmbedwaveLoading(false);
    }
  }, [embedwaveArgs, embedwaveProviders.length]);

  const handleLoadEmbedwaveSources = useCallback(
    async (provider) => {
      const res = await window.electron?.resolveEmbedwaveSource?.(
        embedwaveArgs({
          mode: "sources",
          provider: provider.id,
          providerName: provider.name,
        }),
      );
      return res || { ok: false, error: t("sources.embedwave.loadFailed") };
    },
    [embedwaveArgs, t],
  );

  const handlePickEmbedwaveSource = useCallback(
    async ({ provider, source, remember }) => {
      setEmbedwavePickerOpen(false);
      resetPlayerState();
      const epoch = resolveEpochRef.current + 1;
      resolveEpochRef.current = epoch;
      embedwaveRequestIdRef.current = null;
      embedwaveQualitiesRef.current = null;
      const isCurrent = () => resolveEpochRef.current === epoch && playingRef.current;
      // The guest drops to about:blank while the main process verifies the
      // stream; without this the player area would be a black rectangle. The
      // pick is pending, not current: it must not be marked as playing until
      // the main process returns a verified stream.
      setWebviewLoading(true);
      setEmbedwaveCurrent(null);
      setEmbedwavePending({
        providerId: provider.id,
        providerName: provider.name,
        sourceUrl: source.url,
        sourceLabel: sourceSummary(source) || source.label || null,
      });
      resolvingUrlRef.current = true;
      setResolvingUrl(true);
      const progressKey = `tv_${item.id}_s${selectedSeason}e${selectedEp?.episode_number}`;
      const startTime = storage.get("dlTime_" + progressKey) || 0;
      try {
        const res = await resolveSourceFlow(
          embedwaveArgs({
            mode: "pick",
            provider: provider.id,
            providerName: provider.name,
            url: source.url,
          }),
          { startTime, isCurrent },
        );
        if (resolveEpochRef.current !== epoch || !playingRef.current) return;
        if (!res.ok) {
          embedwaveQualitiesRef.current = null;
          setEmbedwavePending(null);
          setEmbedwaveCurrent(null);
          setResolveError(res.error || t("tv.errors.notFoundOnSource"));
          return;
        }
        if (remember) {
          setPreferredSelection(playerSource, mediaKeyForServer, {
            provider: provider.id,
            resolution: source.resolution ?? null,
            audio: source.audio?.[0] ?? null,
          });
        }
        setMatchedSource(res.matched ? { ...res.matched, source: playerSource } : null);
        embedwaveQualitiesRef.current = Array.isArray(res.qualities)
          ? res.qualities
          : null;
        setEmbedwaveCurrent({
          providerId: res.provider || provider.id,
          providerName: res.providerName || provider.name,
          sourceUrl: res.source?.url || source.url,
          sourceLabel:
            sourceSummary(res.source || source) ||
            res.source?.label ||
            source.label ||
            null,
          release: res.source?.label || source.label || "",
        });
        setEmbedwavePending(null);
        resolvedPlayerUrlRef.current = res.playerUrl;
        setResolvedPlayerUrl(res.playerUrl);
      } catch (e) {
        if (resolveEpochRef.current !== epoch || !playingRef.current) return;
        embedwaveQualitiesRef.current = null;
        setEmbedwavePending(null);
        setEmbedwaveCurrent(null);
        setResolveError(e?.message || t("tv.errors.generic"));
      } finally {
        if (resolveEpochRef.current === epoch) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      }
    },
    [
      embedwaveArgs,
      item.id,
      mediaKeyForServer,
      playerSource,
      resetPlayerState,
      selectedEp?.episode_number,
      selectedSeason,
      t,
    ],
  );

  const handleForgetEmbedwavePin = useCallback(() => {
    clearPreferredSelection(playerSource, mediaKeyForServer);
    setEmbedwavePickerOpen(false);
  }, [playerSource, mediaKeyForServer]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // Close the source dropdown on page scroll or a click outside. Scrolling the
  // dropdown itself must not close it: the list has 21 sources and the capture
  // listener used to swallow every attempt to scroll or drag its scrollbar.
  useEffect(() => {
    if (!showSourceMenu) return;
    const onScroll = (event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest(".source-dropdown") || target === document.body)
      ) {
        return;
      }
      setShowSourceMenu(false);
    };
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest?.(".source-dropdown")
      )
        return;
      setShowSourceMenu(false);
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  const d = details || item;
  // What the download modal needs to resolve the stream on its own, so a
  // download does not require playing the episode first.
  const downloadResolveArgs = useMemo(
    () => ({
      sourceId: playerSource,
      type: "tv",
      title: item.name || item.title,
      originalTitle: d.original_name || null,
      year: (d.first_air_date || "").slice(0, 4) || null,
      season: selectedSeason,
      episode: selectedEp?.episode_number ?? 1,
      tmdbId: item.id,
      apiKey,
    }),
    [
      playerSource,
      item.name,
      item.title,
      d.original_name,
      d.first_air_date,
      selectedSeason,
      selectedEp?.episode_number,
      item.id,
      apiKey,
    ],
  );
  const {
    ratings: mdblistRatings,
    score: mdblistScore,
    loading: mdblistRatingsLoading,
  } = useMediaRatings("tv", item?.id);
  const title = d.name || d.title;
  const year = (d.first_air_date || "").slice(0, 4);
  const status = d.status;

  // ── Season list: prefer episode-group > AniList > TMDB ──────────────────
  // tmdbSeasons excludes specials (season 0) (only for AniList)
  const tmdbSeasons = useMemo(
    () => (d.seasons || []).filter((s) => s.season_number > 0),
    [d.seasons],
  );
  // tmdbSeasonsWithSpecials includes season 0 for display purposes.
  // Excluded for anime: HiAnime
  const tmdbSeasonsWithSpecials = useMemo(() => {
    if (isAnime) return tmdbSeasons;
    if (failedSeasons.has(0)) return tmdbSeasons;
    const specials = (d.seasons || []).filter((s) => s.season_number === 0);
    return [...tmdbSeasons, ...specials];
  }, [d.seasons, tmdbSeasons, isAnime, failedSeasons]);
  const useAnilistSeasons = useMemo(
    () =>
      isAnime &&
      anilistSeasons?.length > 0 &&
      (tmdbSeasons.length <= 1 || anilistSeasons.length > tmdbSeasons.length),
    [isAnime, anilistSeasons, tmdbSeasons],
  );

  // Episode-group virtual seasons (highest priority, e.g. Netflix order)
  const episodeGroupSeasons = useMemo(() => {
    if (!episodeGroupData?.groups) return null;
    return [...episodeGroupData.groups]
      .sort((a, b) => a.order - b.order)
      .map((g, i) => ({
        season_number: i + 1,
        name: g.name || `Season ${i + 1}`,
        episode_count: (g.episodes || []).length,
      }));
  }, [episodeGroupData]);

  const seasons = useMemo(() => {
    if (episodeGroupSeasons) return episodeGroupSeasons;
    if (useAnilistSeasons)
      return anilistSeasons.map((s) => ({
        season_number: s.seasonNum,
        name: s.title || `Season ${s.seasonNum}`,
        episode_count: s.episodes || 0,
      }));
    return tmdbSeasonsWithSpecials;
  }, [episodeGroupSeasons, useAnilistSeasons, anilistSeasons, tmdbSeasonsWithSpecials]);

  // Episodes for the currently selected season from episode group
  const episodeGroupCurrentEpisodes = useMemo(() => {
    if (!episodeGroupData?.groups) return null;
    const sortedGroups = [...episodeGroupData.groups].sort((a, b) => a.order - b.order);
    const group = sortedGroups[selectedSeason - 1];
    if (!group) return null;
    return [...(group.episodes || [])]
      .sort((a, b) => a.order - b.order)
      .map((ep, i) => ({
        ...ep,
        episode_number: i + 1, // display number within this group-season
        _tmdbSeason: ep.season_number, // real TMDB season for player mapping
        _tmdbAbsolute: ep.episode_number, // real TMDB episode for player mapping
      }));
  }, [episodeGroupData, selectedSeason]);

  // ── Episode slice (AniList virtual seasons only) ───────────────────────────
  const getSeasonEpisodes = useCallback(
    (rawEpisodes) => {
      if (!useAnilistSeasons || !rawEpisodes) return rawEpisodes;
      if (tmdbSeasons.length > 1) return rawEpisodes;
      let offset = 0;
      for (const s of anilistSeasons) {
        if (s.seasonNum < selectedSeason) offset += s.episodes || 0;
      }
      const count =
        anilistSeasons.find((s) => s.seasonNum === selectedSeason)?.episodes ||
        rawEpisodes.length;
      return rawEpisodes.slice(offset, offset + count).map((ep, i) => ({
        ...ep,
        episode_number: i + 1,
        _tmdbAbsolute: ep.episode_number,
      }));
    },
    [useAnilistSeasons, tmdbSeasons.length, anilistSeasons, selectedSeason],
  );

  // ── Player episode mapping
  const playerEp = useMemo(() => {
    if (!selectedEp) return { season: selectedSeason, episode: undefined };
    // In episode-group mode: use the real TMDB season/episode stored on the ep
    const rawSeason = selectedEp._tmdbSeason ?? selectedSeason;
    const rawEpisode = selectedEp._tmdbAbsolute ?? selectedEp.episode_number;
    return applyEpisodeMapping(item.id, rawSeason, rawEpisode, episodeGroupMap);
  }, [selectedEp, selectedSeason, item.id, episodeGroupMap]);

  // ── Direct (non-async) player URL ─────────────────────────────────────────
  // Anime-capable sources (Vidnest) use their anime route: AniList id of the
  // selected season + episode number inside that entry + sub/dub.
  // Falls back to the regular TMDB route if no AniList data is available.
  const playerDirectUrl = useMemo(() => {
    let url = null;
    if (isAnime && sourceSupportsAnime(playerSource)) {
      // Wait for AniList data instead of loading the wrong (TMDB) route first
      if (anilistLoading) return null;
      const seasonEntry = anilistSeasons?.find((s) => s.seasonNum === selectedSeason);
      const anilistId = seasonEntry?.id ?? (anilistData?.id || null);
      url = getAnimeSourceUrl(
        playerSource,
        anilistId,
        selectedEp?.episode_number,
        dubMode,
        {},
        anilistData?.idMal ?? null,
      );
    }
    if (!url) {
      url = getSourceUrl(
        playerSource,
        "tv",
        srcId.id,
        playerEp.season,
        playerEp.episode,
        {},
        playerAccentColor,
        playerSubLang,
        preferredServer,
        originalAudioLang,
      );
    }
    if (!url) return null;
    // A provider mirror that answered the health check when the primary did not
    return hostOverride ? urlWithHost(url, hostOverride) : url;
  }, [
    isAnime,
    playerSource,
    anilistLoading,
    anilistSeasons,
    anilistData,
    selectedSeason,
    selectedEp,
    dubMode,
    srcId.id,
    playerEp,
    playerAccentColor,
    playerSubLang,
    preferredServer,
    originalAudioLang,
    hostOverride,
  ]);

  // ── Memoized current season episodes ──────────────────────────────────────
  // While episode group or AniList data is still loading, return [] to prevent
  // a flash of wrong TMDB episodes before the correct data arrives.
  const episodeGroupPending = useMemo(
    () => !!EPISODE_GROUP_IDS[Number(item.id)] && !episodeGroupData,
    [item.id, episodeGroupData],
  );
  const currentSeasonEpisodes = useMemo(() => {
    if (episodeGroupPending) return [];
    if (anilistLoading) return [];
    return episodeGroupCurrentEpisodes || getSeasonEpisodes(seasonData?.episodes) || [];
  }, [
    episodeGroupPending,
    anilistLoading,
    episodeGroupCurrentEpisodes,
    getSeasonEpisodes,
    seasonData,
  ]);

  // Auto-select specific episode when navigating from "Continue Watching" / history.
  // Key includes item.id + item.episode so the ref resets whenever the target changes.
  const autoSelectKeyRef = useRef(null);
  useEffect(() => {
    if (!item.episode || currentSeasonEpisodes.length === 0) return;
    const key = `${item.id}_e${item.episode}`;
    if (autoSelectKeyRef.current === key) return; // already handled this target
    const target = Number(item.episode);
    const ep = currentSeasonEpisodes.find((e) => e.episode_number === target);
    if (ep) {
      autoSelectKeyRef.current = key;
      setSelectedEp(ep);
    }
  }, [item.id, item.episode, currentSeasonEpisodes]);

  // ── Downloads lookup map: O(1) per episode instead of O(n) ───────────────
  const downloadsByEpisodeKey = useMemo(() => {
    const map = new Map();
    for (const dl of downloads || []) {
      if (
        dl.mediaType === "tv" &&
        (dl.tmdbId === item.id || dl.mediaId === item.id) &&
        (dl.status === "completed" ||
          dl.status === "local" ||
          dl.status === "downloading")
      ) {
        map.set(`s${dl.season}e${dl.episode}`, dl);
      }
    }
    return map;
  }, [downloads, item.id]);

  // Prefer AniList metadata for anime when available
  const { regular: displaySeasonCount, specials } = seasonSummary(
    seasons,
    d.number_of_seasons,
  );
  const displayEpisodeCount = useMemo(
    () =>
      anilistLoading
        ? null
        : useAnilistSeasons
          ? anilistSeasons.reduce((sum, s) => sum + (s.episodes || 0), 0)
          : d.number_of_episodes || 0,
    [anilistLoading, useAnilistSeasons, anilistSeasons, d.number_of_episodes],
  );

  const displayOverview = useMemo(
    () =>
      anilistLoading
        ? null
        : isAnime && anilistData?.description
          ? cleanAnilistDescription(anilistData.description)
          : d.overview,
    [anilistLoading, isAnime, anilistData?.description, d.overview],
  );
  const displayScore = useMemo(
    () =>
      anilistLoading
        ? null
        : isAnime && anilistData?.averageScore
          ? (anilistData.averageScore / 10).toFixed(1)
          : d.vote_average > 0
            ? d.vote_average.toFixed(1)
            : null,
    [anilistLoading, isAnime, anilistData?.averageScore, d.vote_average],
  );
  const displayGenres = useMemo(
    () =>
      anilistLoading
        ? []
        : isAnime && anilistData?.genres?.length
          ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
          : d.genres || [],
    [anilistLoading, isAnime, anilistData?.genres, d.genres],
  );

  // ── Season watched helpers ─────────────────────────────────────────────────
  // Memoized map: seasonNum → "all" | "some" | "none"
  // Recomputed only when watched/seasons change, not on every render.
  const seriesKey = `tv_${item.id}`;
  const seriesWatched = !!watched?.[seriesKey];
  const primaryEpisode = useMemo(
    () =>
      heroEpisode({
        episodes: currentSeasonEpisodes,
        seriesKey,
        season: selectedSeason,
        preferred: selectedEp?.episode_number,
        watched,
        progress,
        restricted,
        isUnreleased,
      }),
    [
      currentSeasonEpisodes,
      seriesKey,
      selectedSeason,
      selectedEp,
      watched,
      progress,
      restricted,
    ],
  );
  const seasonWatchedMap = useMemo(() => {
    const map = {};
    for (const s of seasons) {
      const num = s.season_number;
      if (seriesWatched && !isUnreleased(s.air_date)) {
        map[num] = "all";
        continue;
      }
      const count =
        num === selectedSeason
          ? currentSeasonEpisodes.length || s.episode_count || 0
          : s.episode_count || 0;
      if (!count) {
        map[num] = "none";
        continue;
      }
      let watchedCount = 0;
      for (let i = 1; i <= count; i++) {
        if (watched?.[`tv_${item.id}_s${num}e${i}`]) watchedCount++;
      }
      if (watchedCount === 0) {
        map[num] = "none";
      } else if (watchedCount === count) {
        map[num] = "all";
      } else {
        const pct = watchedCount / count;
        map[num] = pct < 0.375 ? "some25" : pct < 0.625 ? "some50" : "some75";
      }
    }
    return map;
  }, [seasons, selectedSeason, currentSeasonEpisodes, watched, item.id, seriesWatched]);

  const isSeasonWatched = useCallback(
    (seasonNum) => seasonWatchedMap[seasonNum] === "all",
    [seasonWatchedMap],
  );

  const markSeasonWatched = useCallback(
    (seasonNum) => {
      const seasonInfo = seasons.find((s) => s.season_number === seasonNum);
      const episodes = seasonNum === selectedSeason ? currentSeasonEpisodes : null;
      const count = episodes?.length || seasonInfo?.episode_count || 0;
      for (let i = 1; i <= count; i++) {
        if (episodes) {
          const ep = episodes.find((e) => e.episode_number === i);
          if (ep && isUnreleased(ep.air_date)) continue;
        }
        onMarkWatched?.(`tv_${item.id}_s${seasonNum}e${i}`, {
          ...details,
          media_type: "tv",
          season: seasonNum,
          episode: i,
        });
      }
    },
    [seasons, selectedSeason, currentSeasonEpisodes, item.id, onMarkWatched, details],
  );

  const markSeasonUnwatched = useCallback(
    (seasonNum) => {
      const seasonInfo = seasons.find((s) => s.season_number === seasonNum);
      const episodes = seasonNum === selectedSeason ? currentSeasonEpisodes : null;
      const count = episodes?.length || seasonInfo?.episode_count || 0;
      for (let i = 1; i <= count; i++) {
        onMarkUnwatched?.(`tv_${item.id}_s${seasonNum}e${i}`);
      }
    },
    [seasons, selectedSeason, currentSeasonEpisodes, item.id, onMarkUnwatched],
  );

  const currentProgressKey = selectedEp
    ? `tv_${item.id}_s${selectedSeason}e${selectedEp.episode_number}`
    : null;

  // Resume where the user stopped, and skip ±90 s, on every embed provider.
  // The app's own overlay (resume toast, ±90 s) follows the pointer: it appears
  // on mouse movement and hides again after a short idle, so it never sits on
  // top of the provider's controls.
  const [controlsVisible, setControlsVisible] = useState(false);
  const controlsTimerRef = useRef(null);
  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => setControlsVisible(false), 2600);
  }, []);
  useEffect(
    () => () => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    },
    [],
  );

  const { seek: seekPlayer, toast: playerToast } = usePlayerSeek({
    playing,
    progressKey: currentProgressKey,
    isAsync,
    playerSource,
    webviewRef,
    pipWebContentsIdRef,
  });

  useEffect(() => {
    if (playerToast) showControls();
  }, [playerToast, showControls]);

  // Check if currently-playing episode is already downloaded or downloading
  const currentEpDownload = selectedEp
    ? (downloadsByEpisodeKey.get(`s${selectedSeason}e${selectedEp.episode_number}`) ??
      null)
    : null;

  // Reset auto-mark guard and autoplay when episode changes
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
    durationRef.current = 0;
    localCountdownStartedRef.current = false;
    resetAutoplayRef.current?.();
  }, [currentProgressKey]);

  // Show loader instantly when playback starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload the streaming page.
  useLayoutEffect(() => {
    if (playing) return; // only act when playing stops
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cahce
  useEffect(() => {
    return () => {
      resolveEpochRef.current += 1;
      embedwaveRequestIdRef.current = null;
      embedwaveQualitiesRef.current = null;
      window.electron?.playerStopped?.();
    };
  }, []);

  // Attach webview load events so we know when the new source has painted.
  // Also poll for video duration so AniSkip markers appear without waiting for the 5s progress tick.
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const done = () => setWebviewLoading(false);
    let disposed = false;

    // The local player announces the slot of the variant that reached
    // canplay. Only trust it on our own local player page, only for the page
    // this resolution started, and only for the qualities it returned.
    const onConsole = (...args) => {
      if (disposed) return;
      if (sourceResolver(playerSource) !== "embedwave") return;
      const first = args[0];
      const message = String(
        (first && typeof first === "object" && first.message) || args[2] || "",
      );
      const slot = parseQualitySignal(message);
      if (slot == null) return;
      let guestUrl = "";
      try {
        guestUrl = wv.getURL();
      } catch {}
      if (!samePlaybackLocation(guestUrl, resolvedPlayerUrlRef.current)) return;
      const qualities = embedwaveQualitiesRef.current;
      const next = Array.isArray(qualities) ? qualities[slot] : null;
      if (!next?.url) return;
      setEmbedwaveCurrent((prev) => {
        if (!prev) return prev;
        const sourceLabel = next.label || prev.sourceLabel;
        if (prev.sourceUrl === next.url && prev.sourceLabel === sourceLabel) {
          return prev;
        }
        // The variant that is playing now is the release subtitles are matched to.
        return {
          ...prev,
          sourceUrl: next.url,
          sourceLabel,
          release: next.label || prev.release,
        };
      });
    };

    const onLoad = () => {
      // While an async source is still resolving the guest sits on about:blank.
      // That load says nothing about the stream and must not take the loading
      // screen down.
      let guestUrl = "";
      try {
        guestUrl = wv.getURL();
      } catch {}
      if (
        !guestLoadCounts({
          asyncSource: isAsync,
          hasResolvedUrl: !!resolvedPlayerUrlRef.current,
          guestUrl,
        })
      ) {
        return;
      }
      recordSourceSuccess(playerSource);
      done();
    };
    const onFail = (event) => {
      // Sub-frame and cancelled navigations say nothing about the provider.
      if (event?.isMainFrame === false || event?.errorCode === -3) {
        done();
        return;
      }
      // The local player page is ours; if it genuinely fails to load, show the
      // error instead of leaving a black rectangle, and do not blame the
      // provider for it.
      if (
        sourceResolver(playerSource) === "embedwave" &&
        isLocalPlaybackUrl(resolvedPlayerUrlRef.current)
      ) {
        setResolveError(event?.errorDescription || `ERR ${event?.errorCode ?? "?"}`);
        done();
        return;
      }
      recordSourceFailure(
        playerSource,
        event?.errorDescription || `ERR ${event?.errorCode ?? "?"}`,
      );
      done();
    };
    wv.addEventListener("did-finish-load", onLoad);
    wv.addEventListener("did-fail-load", onFail);
    wv.addEventListener("console-message", onConsole);

    // Poll up to 30s for video duration (metadata may load after buffering starts).
    // Only needed for AniSkip markers on async (anime) sources.
    let attempts = 0;
    const pollDuration = !isAsync
      ? null
      : setInterval(async () => {
          if (durationRef.current > 0 || attempts++ > 30) {
            clearInterval(pollDuration);
            return;
          }
          try {
            const dur = await wv.executeJavaScript(
              `(() => { const v = document.querySelector('video'); return (v && v.duration > 0 && isFinite(v.duration)) ? v.duration : null; })()`,
            );
            if (dur) {
              durationRef.current = dur;
              // let markers re-render
              setSkipTimings((t) => (t ? { ...t } : t));
              clearInterval(pollDuration);
            }
          } catch {}
        }, 1000);

    return () => {
      disposed = true;
      wv.removeEventListener("did-finish-load", onLoad);
      wv.removeEventListener("did-fail-load", onFail);
      wv.removeEventListener("console-message", onConsole);
      clearInterval(pollDuration);
    };
  }, [playing, playerSource, isAsync, item.id, selectedEp?.episode_number]);

  // Health-check the provider's host before loading it. These domains rotate;
  // a dead host must show up as unavailable instead of silently swapping the
  // user to another server. Only host-level failures count (DNS / TLS / 5xx):
  // a bot check or a 403 means the host is alive.
  useEffect(() => {
    setUnhealthyHost(false);
  }, [playerSource, playerDirectUrl]);

  useEffect(() => {
    if (!playing || isAsync || !playerDirectUrl) return;
    if (sourceIsDisabled(playerSource)) return;
    let cancelled = false;
    const run = async () => {
      const api = window.electron;
      if (!api?.checkSourceHealth) return;
      setResolveError(null);
      let res = null;
      try {
        res = await api.checkSourceHealth(playerDirectUrl);
      } catch {
        res = null;
      }
      if (cancelled || !res) return;
      if (res.ok) return;
      // A byte-identical mirror of the same provider comes before giving up.
      const mirrors = sourceAltHosts(playerSource);
      if (mirrors.length && !hostOverride) {
        setHostOverride(mirrors[0]);
        return;
      }
      recordSourceFailure(playerSource, res.reason);
      setUnhealthyHost(true);
      setWebviewLoading(false);
      setResolveError(res.reason || t("sources.unavailable"));
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [playing, isAsync, playerDirectUrl, playerSource, hostOverride, t]);

  // ── AniSkip: fetch timings when episode changes ───────────────────────────
  useEffect(() => {
    setSkipTimings(null);
    setSkipPrompt(null);
    if (introSkipMode === "off" || !isAsync || !isAnime) return;
    const anilistId = anilistData?.idMal;
    const epNum = selectedEp?.episode_number;
    if (!anilistId || !epNum) return;

    let cancelled = false;
    fetchAniSkipTimings(anilistId, epNum).then((timings) => {
      if (!cancelled) setSkipTimings(timings);
    });
    return () => {
      cancelled = true;
    };
  }, [
    anilistData?.idMal,
    selectedEp?.episode_number,
    playerSource,
    isAnime,
    introSkipMode,
  ]);

  // ── AniSkip: auto-skip or show manual prompt ─────────────────
  // ── AniSkip: manual skip handler ─────────────────────────────────────────
  const handleManualSkip = useCallback(async () => {
    if (!skipPrompt || !skipTimings?.[skipPrompt]) return;
    const rawEnd = skipTimings[skipPrompt].endTime;
    const endTime = Number(rawEnd);
    if (!Number.isFinite(endTime)) return;
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      await wv.executeJavaScript(
        `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${endTime}; })()`,
      );
    } catch {}
    setSkipPrompt(null);
  }, [skipPrompt, skipTimings]);

  // Use webview before-input-event so Enter reaches main-ui before the webview
  // handles it (avoids the webview's Space/Enter play-pause intercepting it).
  useEffect(() => {
    if (!skipPrompt) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const handler = (e) => {
      if (e.key === "Return" && e.type === "keyDown") {
        handleManualSkip();
      }
    };
    wv.addEventListener("before-input-event", handler);
    return () => wv.removeEventListener("before-input-event", handler);
  }, [skipPrompt, handleManualSkip]);

  // Unified progress/skip timing tick for HiAnime and other sources.
  // Skip detection runs every tick, progress is saved every 5th tick (5s).
  useEffect(() => {
    const aniSkipActive =
      introSkipMode !== "off" && playing && !!skipTimings && isAsync;

    if (!aniSkipActive) setSkipPrompt(null);
    if (!playing || !currentProgressKey) return;

    const TICK = aniSkipActive ? 1000 : 5000;
    let tickCount = 0;
    let interval = null;

    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;

          let result;
          const eventResult = readPlayerEvents();
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (eventResult) {
            // Documented provider postMessage events (fresh data only)
            result = eventResult;
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(wv.getWebContentsId());
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }

          // ── AniSkip logic: runs every tick (only when aniSkipActive) ────
          if (aniSkipActive && result?.currentTime != null) {
            const ct = result.currentTime;
            const { intro, outro } = skipTimings;
            const inIntro = intro && ct >= intro.startTime && ct < intro.endTime - 1;
            const inOutro = outro && ct >= outro.startTime && ct < outro.endTime - 1;
            const activeSegment = inIntro ? "intro" : inOutro ? "outro" : null;
            if (!activeSegment) {
              setSkipPrompt(null);
            } else if (introSkipMode === "auto") {
              setSkipPrompt(null);
              const endTime = Number(skipTimings[activeSegment].endTime);
              if (Number.isFinite(endTime)) {
                try {
                  await wv.executeJavaScript(
                    `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${endTime}; })()`,
                  );
                } catch {}
              }
            } else {
              setSkipPrompt(activeSegment);
            }
          }

          // ── Progress logic: every 5s regardless of tick rate ────────────
          tickCount++;
          if (aniSkipActive && tickCount % 5 !== 0) return;

          if (result && result.duration > 0) {
            durationRef.current = result.duration;
            const ct = result.currentTime;

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(currentProgressKey, Math.min(p, 100));
            // Also persist actual seconds so DownloadsPage can show resume position
            storage.set("dlTime_" + currentProgressKey, Math.floor(ct));

            // Auto-mark watched: a percentage of the runtime, so a short episode
            // is not marked while a third of it is still playing. The seconds
            // threshold stays as a fallback for very long episodes.
            const remaining = result.duration - ct;
            const watchedPct = (ct / result.duration) * 100;
            if (
              !autoMarkedRef.current &&
              (watchedPct >= WATCHED_PERCENT ||
                (remaining <= watchedThreshold && remaining >= 0))
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(
                currentProgressKey,
                {
                  ...d,
                  media_type: "tv",
                  season: selectedSeason,
                  episode: selectedEp?.episode_number,
                  episodeName: selectedEp?.name || null,
                },
                { source: "auto" },
              );
            }

            // Autoplay trigger
            if (remaining <= watchedThreshold && !localCountdownStartedRef.current) {
              localCountdownStartedRef.current = true;
              setCountdownStartedRef.current?.(true);
              triggerAutoplayRef.current?.();
            }
          }
        } catch {}
      }, TICK);
    }, 3000);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      setSkipPrompt(null);
    };
  }, [
    playing,
    skipTimings,
    playerSource,
    introSkipMode,
    currentProgressKey,
    watchedThreshold,
    progressViaFrames,
    readPlayerEvents,
  ]);

  // Skip backward/forward by N seconds via webview JS injection
  const seekBy = useCallback(async (seconds) => {
    try {
      const wv = webviewRef.current;
      if (!wv) return;
      await wv.executeJavaScript(`
        (() => {
          const v = document.querySelector('video');
          if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + ${seconds}));
        })()
      `);
    } catch {}
  }, []);

  useEffect(() => {
    const wv = webviewRef.current;
    // The script checks the guest document for the built-in player marker.
    if (!wv || !playing) return undefined;

    const inject = () => {
      wv.executeJavaScript(SKIP_CONTROLS_JS).catch(() => {});
    };

    wv.addEventListener("dom-ready", inject);

    try {
      inject();
    } catch {}

    return () => {
      wv.removeEventListener("dom-ready", inject);
      try {
        wv.executeJavaScript(REMOVE_SKIP_CONTROLS_JS);
      } catch {}
    };
  }, [playing, playerSource]);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Runs for any source (not just async ones) since it only needs a <video>
  // element inside the webview. Also lets the app-wide gamepad navigation
  // (App.jsx) know to stand down while a video is actually playing.
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener("streambert:gamepad-settings-changed", handler);
  }, []);

  useEffect(() => {
    setPlayerGamepadActive(gamepadEnabled && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  const playEpisode = useCallback(
    (ep) => {
      setM3u8Url(null);
      setInterceptedSubs([]);
      resolvedPlayerUrlRef.current = null;
      setResolvedPlayerUrl(null);
      resolvingUrlRef.current = false;
      setResolvingUrl(false);
      setResolveError(null);
      setSelectedEp(ep);
      setPlaying(true);
      onHistory({
        ...d,
        media_type: "tv",
        season: selectedSeason,
        episode: ep.episode_number,
        episodeName: ep.name,
      });
      // d and selectedSeason are stable within a season view; onHistory is useCallback in App
    },
    [d, selectedSeason, onHistory],
  );

  // "Watch Now" in the hero opens this page with `autoplay`: start the episode
  // the page selected instead of waiting for a second click.
  const autoplayRequested = useRef(!!item.autoplay);
  useEffect(() => {
    if (!autoplayRequested.current || !selectedEp || playing || restricted) return;
    autoplayRequested.current = false;
    playEpisode(selectedEp);
  }, [selectedEp, playing, restricted, playEpisode]);

  const nextEp = useMemo(() => {
    if (!selectedEp || !currentSeasonEpisodes) return null;
    const idx = currentSeasonEpisodes.findIndex(
      (e) => e.episode_number === selectedEp.episode_number,
    );
    if (idx >= 0 && idx < currentSeasonEpisodes.length - 1) {
      const candidate = currentSeasonEpisodes[idx + 1];
      // Never autoplay an episode that has not aired yet
      return isUnreleased(candidate.air_date) ? null : candidate;
    }
    return null;
  }, [selectedEp, currentSeasonEpisodes]);

  const {
    autoplayCountdown,
    countdownStarted,
    setCountdownStarted,
    triggerAutoplay,
    cancelAutoplay,
    playNow,
    resetAutoplay,
  } = useAutoplay({ nextEp, playEpisode, restricted });

  useEffect(() => {
    resetAutoplayRef.current = resetAutoplay;
    triggerAutoplayRef.current = triggerAutoplay;
    setCountdownStartedRef.current = setCountdownStarted;
  }, [resetAutoplay, triggerAutoplay, setCountdownStarted]);

  useEffect(() => {
    localCountdownStartedRef.current = countdownStarted;
  }, [countdownStarted]);

  const autoplayNextLayout = storage.get(STORAGE_KEYS.AUTOPLAY_NEXT_LAYOUT) || "right";

  // ── Fullscreen ────────────────────────────────────────────────────────────
  // The app owns fullscreen: the player wrapper is the fullscreen element, so
  // everything the app draws over the provider's video stays visible (the Next
  // Up prompt, the skip buttons, the subtitle layer and its panel). A provider's
  // own fullscreen button reaches the app through the fullscreen bridge; a guest
  // that still goes native (a frame the bridge did not reach) falls back to the
  // CSS overlay.
  useEffect(() => {
    if (!playing) return undefined;
    const mark = (on) => {
      setPlayerFullscreen(on);
      if (on) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
    };
    const syncGuest = (on) => {
      const id = webviewRef.current?.getWebContentsId?.() ?? null;
      if (id != null)
        window.electron?.syncGuestFullscreen?.({ webContentsId: id, active: on });
    };
    // The browser can refuse to fullscreen the host element (it may have no
    // user gesture of its own); the window itself then goes fullscreen, so the
    // button never leaves the player enlarged inside a windowed app.
    const enter = () => {
      const wrap = playerWrapRef.current;
      if (wrap && typeof wrap.requestFullscreen === "function") {
        try {
          const result = wrap.requestFullscreen();
          if (result && typeof result.then === "function") {
            result
              .then(() => mark(true))
              .catch(() => {
                window.electron?.setWindowFullscreen?.(true);
                mark(true);
              });
            return;
          }
          mark(true);
          return;
        } catch {
          // fall through to the window
        }
      }
      window.electron?.setWindowFullscreen?.(true);
      mark(true);
    };
    const leave = () => {
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      window.electron?.setWindowFullscreen?.(false);
      mark(false);
    };
    // Esc pressed in the app's own UI while the window is fullscreen.
    const onKey = (event) => {
      if (event.key !== "Escape" || event.repeat) return;
      if (
        !document.fullscreenElement &&
        !document.documentElement.hasAttribute("data-player-fullscreen")
      )
        return;
      leave();
    };
    document.addEventListener("keydown", onKey, true);
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => mark(true));
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => leave());
    const requestH = window.electron?.onWebviewFullscreenRequest?.(({ want }) => {
      const wrap = playerWrapRef.current;
      if (!wrap) return;
      if (!want) {
        leave();
        return;
      }
      if (document.fullscreenElement === wrap) return;
      enter();
    });
    // The window left fullscreen without the guest asking (Esc, the window
    // manager): follow it and tell the guest.
    const windowH = window.electron?.onWindowFullscreenChanged?.(({ active }) => {
      if (!active && document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      mark(active);
      syncGuest(active);
    });
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
      if (requestH) window.electron?.offWebviewFullscreenRequest?.(requestH);
      if (windowH) window.electron?.offWindowFullscreenChanged?.(windowH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [playing]);

  // Keep the app in step with the browser: Esc leaves fullscreen without the
  // guest asking for it, and the guest's frames have to be told.
  useEffect(() => {
    const onChange = () => {
      const active = !!document.fullscreenElement;
      setPlayerFullscreen(active);
      if (active) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
      const id = webviewRef.current?.getWebContentsId?.() ?? null;
      if (id != null)
        window.electron?.syncGuestFullscreen?.({ webContentsId: id, active });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  const effectiveYear =
    year ||
    (isAnime && anilistData?.startDate?.year ? String(anilistData.startDate.year) : "");
  const mediaName = selectedEp
    ? `${title}${effectiveYear ? ` (${effectiveYear})` : ""} S${String(selectedSeason).padStart(2, "0")} E${String(selectedEp.episode_number).padStart(2, "0")}`
    : title;

  const currentEpWatched = currentProgressKey
    ? seriesWatched || !!watched?.[currentProgressKey]
    : false;

  // The compact sticky bar appears once the hero has scrolled away.
  const heroRef = useRef(null);
  const [heroGone, setHeroGone] = useState(false);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setHeroGone(!entry.isIntersecting),
      { threshold: 0 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, [loading]);

  const activeSeasonName =
    seasons.find((s) => s.season_number === selectedSeason)?.name ||
    (selectedSeason === 0
      ? t("tv.episodes.specials")
      : t("tv.episodes.season", { number: selectedSeason }));

  // A card action can ask for an episode that is not the one on screen: the
  // modal then resolves that stream itself instead of reusing the played one.
  const dlTargetIsPlaying =
    !!dlTarget &&
    playing &&
    selectedSeason === dlTarget.season &&
    selectedEp?.episode_number === dlTarget.episode;
  const dlMediaName = dlTarget
    ? `${title}${effectiveYear ? ` (${effectiveYear})` : ""} S${String(dlTarget.season).padStart(2, "0")} E${String(dlTarget.episode).padStart(2, "0")}`
    : mediaName;

  return (
    <div className="fade-in detail-page">
      {loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}
      {!loading && (
        <>
          <div
            className={`detail-sticky${heroGone ? " detail-sticky--on" : ""}`}
            aria-hidden={!heroGone}
          >
            <button
              className="detail-sticky__back"
              onClick={onBack}
              tabIndex={heroGone ? 0 : -1}
            >
              <BackIcon /> {t("detail.stickyBack", { defaultValue: "Back" })}
            </button>
            <div className="detail-sticky__title" title={title}>
              {title}
            </div>
            <div className="detail-sticky__season" title={activeSeasonName}>
              {activeSeasonName}
            </div>
          </div>
          <div className="detail-hero" ref={heroRef}>
            <DetailBackdrop path={d.backdrop_path} backdrops={d.images?.backdrops} />
            <div className="detail-gradient" />
            <div className="detail-text-scrim" />
            <button className="detail-back" onClick={onBack}>
              <BackIcon /> {t("tv.back")}
            </button>
            <div className="detail-content">
              <div className="detail-poster">
                {d.poster_path ? (
                  <img src={imgUrl(d.poster_path)} alt={title} loading="lazy" />
                ) : (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text3)",
                    }}
                  >
                    <TVIcon />
                  </div>
                )}
              </div>
              <div className="detail-info">
                <h1 className="detail-title">{title}</h1>
                <div className="detail-facts">
                  {year && <span>{year}</span>}
                  {!anilistLoading && displaySeasonCount > 0 && (
                    <span>{t("tv.seasonCount", { count: displaySeasonCount })}</span>
                  )}
                  {displayEpisodeCount > 0 && (
                    <span>{t("tv.episodeCount", { count: displayEpisodeCount })}</span>
                  )}
                  {!anilistLoading && specials > 0 && (
                    <span>{t("tv.specialCount", { count: specials })}</span>
                  )}
                  {d.original_language && (
                    <span>{d.original_language.toUpperCase()}</span>
                  )}
                </div>
                <div className="detail-badges">
                  {status && <span className="detail-badge">{status}</span>}
                  {rating.cert && (
                    <span
                      className={`detail-badge detail-cert${restricted ? " detail-cert--restricted" : ""}`}
                      title={restricted ? t("tv.ageRestrictedSetting") : undefined}
                    >
                      {restricted && <RatingLockIcon size={11} />}
                      {rating.cert}
                    </span>
                  )}
                </div>
                <div className="detail-ratings">
                  <PrimaryRating ratings={mdblistRatings} fallback={displayScore} />
                  {mdblistRatingsLoading && !mdblistRatings ? (
                    <span className="detail-ratings__loading">
                      {t("ratings.loading")}
                    </span>
                  ) : (
                    <RatingChips
                      ratings={mdblistRatings}
                      score={mdblistScore}
                      exclude={
                        primaryRatingSource(mdblistRatings) ||
                        (displayScore ? "tmdb" : null)
                      }
                    />
                  )}
                </div>
                <div className="detail-actions">
                  {!playing && !loadingSeason && primaryEpisode && (
                    <button
                      className="btn btn-primary"
                      onClick={() => playEpisode(primaryEpisode.episode)}
                    >
                      <PlayIcon />{" "}
                      {t(primaryEpisode.resume ? "continue.resume" : "movie.play")}{" "}
                      {t("library.lastEpisode", {
                        season: selectedSeason,
                        episode: primaryEpisode.episode.episode_number,
                      })}
                    </button>
                  )}
                  {!primaryEpisode && (
                    <button
                      className="btn btn-primary"
                      onClick={() => setShowSeasonDownload(true)}
                      disabled={!currentSeasonEpisodes.length}
                      title={t("seasonDownload.title")}
                    >
                      <DownloadIcon />{" "}
                      {selectedSeason === 0
                        ? t("tv.episodes.downloadSpecials", {
                            defaultValue: "Download Specials",
                          })
                        : t("tv.episodes.downloadSeasonNumber", {
                            number: selectedSeason,
                            defaultValue: "Download Season {{number}}",
                          })}
                    </button>
                  )}
                  {trailerKey &&
                    (restricted ? (
                      <button
                        className="btn btn-secondary btn-restricted"
                        disabled
                        title={t("tv.ageRestrictedRatingSetting")}
                      >
                        🔒 {t("tv.trailer")}
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary"
                        onClick={() => setShowTrailer(true)}
                      >
                        <TrailerIcon /> {t("tv.trailer")}
                      </button>
                    ))}
                  <button
                    className={`btn detail-toggle${isSaved ? " detail-toggle--on" : ""}`}
                    onClick={onSave}
                    aria-pressed={isSaved}
                  >
                    {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                    {isSaved ? t("tv.saved") : t("common.save")}
                  </button>
                  <button
                    className={`btn detail-toggle detail-toggle--watched${seriesWatched ? " detail-toggle--on" : ""}`}
                    aria-pressed={seriesWatched}
                    onClick={() =>
                      seriesWatched
                        ? onMarkUnwatched?.(seriesKey)
                        : onMarkWatched?.(seriesKey, { ...d, media_type: "tv" })
                    }
                  >
                    {seriesWatched ? <WatchedIcon size={16} /> : <EyeIcon />}{" "}
                    {seriesWatched
                      ? t("tv.watchedVerb", { defaultValue: "Watched" })
                      : t("tv.markWatchedVerb", { defaultValue: "Mark watched" })}
                  </button>
                </div>
                <p className="detail-overview">{displayOverview}</p>
                <div className="genres">
                  {displayGenres.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="genre-tag genre-tag--button"
                      title={g.name}
                      onClick={() =>
                        onOpenCategory?.({
                          kind: "discover",
                          id: `genre-${g.id}`,
                          mediaType: "tv",
                          title: g.name,
                          filters: { withGenres: String(g.id) },
                        })
                      }
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
                <BrandRow
                  item={{ ...item, media_type: "tv" }}
                  onOpenCategory={onOpenCategory}
                />
                <ImdbFacts
                  certificate={rating.cert}
                  type="tv"
                  id={item.id}
                  apiKey={apiKey}
                  ratings={mdblistRatings}
                />
              </div>
            </div>
          </div>

          {playing && selectedEp && (
            <div className="section">
              <div
                style={{
                  marginBottom: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <span className="tag tag-red">
                  {t("tv.player.seasonEpisodeShort", {
                    season: selectedSeason,
                    episode: selectedEp.episode_number,
                  })}
                </span>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{selectedEp.name}</span>
                {currentEpWatched ? (
                  <button
                    className="btn btn-ghost watched-btn"
                    style={{ marginLeft: "auto" }}
                    onClick={() =>
                      onMarkUnwatched?.(seriesWatched ? seriesKey : currentProgressKey)
                    }
                  >
                    <WatchedIcon size={14} />{" "}
                    {t(seriesWatched ? "mediaCard.undoSeries" : "tv.player.watched")}
                  </button>
                ) : (
                  <button
                    className="btn btn-ghost"
                    style={{ marginLeft: "auto" }}
                    onClick={() =>
                      onMarkWatched?.(currentProgressKey, {
                        ...details,
                        media_type: "tv",
                        season: selectedSeason,
                        episode: selectedEp?.episode_number,
                        episodeName: selectedEp?.name,
                      })
                    }
                  >
                    ✓ {t("tv.player.markWatched")}
                  </button>
                )}
              </div>
              <div
                className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}`}
                ref={playerWrapRef}
                onMouseMove={showControls}
              >
                {/* Universal source-loading overlay, shown instantly on every source/episode switch */}
                {webviewLoading && !resolveError && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 10,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.92)",
                      gap: 14,
                      borderRadius: "inherit",
                    }}
                  >
                    {sourceResolver(playerSource) === "embedwave" ? (
                      <EmbedwaveLoader
                        providers={embedwaveProviders}
                        current={embedwaveCurrent}
                        pending={embedwavePending}
                        playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                        title={selectedEp?.name || title}
                        backdrop={
                          selectedEp?.still_path || d.backdrop_path
                            ? imgUrl(selectedEp?.still_path || d.backdrop_path, "w780")
                            : null
                        }
                      />
                    ) : sourceResolver(playerSource) === "arabic" ? (
                      <ArabicSourceLoader
                        playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                      />
                    ) : sourceIsAsync(playerSource) ? (
                      <HiAnimeLoader
                        what="episode"
                        playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                      />
                    ) : (
                      <>
                        <div className="spinner" />
                        <span style={{ fontSize: 14, color: "var(--text2)" }}>
                          {t("tv.player.loadingSource", {
                            source:
                              PLAYER_SOURCES.find((s) => s.id === playerSource)
                                ?.label ?? t("tv.player.sourceFallback"),
                          })}
                        </span>
                      </>
                    )}
                  </div>
                )}
                {/* error if lookup failed */}
                {resolveError && !resolvingUrl && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 10,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.85)",
                      gap: 10,
                      borderRadius: "inherit",
                    }}
                  >
                    <span style={{ fontSize: 28 }}>⚠️</span>
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {unhealthyHost
                        ? t("sources.unavailable")
                        : sourceIsTitleResolved(playerSource)
                          ? t("tv.errors.notFoundOnSource")
                          : t("tv.errors.episodeNotFound")}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      {resolveError}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      {t("tv.errors.trySourceOrDub")}
                    </span>
                  </div>
                )}
                {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
                {srcId.error && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 11,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.85)",
                      gap: 10,
                      borderRadius: "inherit",
                    }}
                  >
                    <span style={{ fontSize: 28 }}>⚠️</span>
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {t("tv.errors.resolveIdFailed", {
                        idLabel: srcId.idLabel,
                      })}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      {t("tv.errors.errorTrySource", { error: srcId.error })}
                    </span>
                  </div>
                )}
                {/* Pop-out active: main stream paused, pop-out has real player */}
                {pipOpen && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 20,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.92)",
                      gap: 16,
                      borderRadius: "inherit",
                    }}
                  >
                    <PopOutIcon size={36} />
                    <span
                      style={{
                        fontSize: 15,
                        color: "var(--text1)",
                        fontWeight: 600,
                      }}
                    >
                      {t("tv.popout.playing")}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: "var(--text2)",
                        textAlign: "center",
                        maxWidth: 260,
                      }}
                    >
                      {t("tv.popout.closingReloads")}
                    </span>
                    <button
                      className="player-overlay-btn"
                      onClick={() => window.electron?.closePipWindow?.()}
                      style={{ marginTop: 4 }}
                    >
                      {t("tv.popout.closeReturn")}
                    </button>
                  </div>
                )}
                {autoplayCountdown !== null && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 30,
                      display: "flex",
                      justifyContent:
                        autoplayNextLayout === "left" ? "flex-start" : "flex-end",
                      background: "rgba(0,0,0,0.88)",
                      borderRadius: "inherit",
                      backdropFilter: "blur(6px)",
                      animation: "fadeIn 0.4s ease",
                    }}
                  >
                    <div
                      style={{
                        width: "40%",
                        minWidth: "320px",
                        maxWidth: "480px",
                        height: "100%",
                        background:
                          autoplayNextLayout === "left"
                            ? "linear-gradient(90deg, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.85) 60%, rgba(0,0,0,0) 100%)"
                            : "linear-gradient(270deg, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.85) 60%, rgba(0,0,0,0) 100%)",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "center",
                        padding: "40px",
                        boxSizing: "border-box",
                        textAlign: "left",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "11px",
                          fontWeight: "700",
                          letterSpacing: "1.5px",
                          textTransform: "uppercase",
                          color: "var(--red)",
                          marginBottom: "8px",
                        }}
                      >
                        {t("tv.autoplay.upNext")}
                      </div>

                      {/* Cover Still */}
                      <div
                        style={{
                          width: "100%",
                          aspectRatio: "16/9",
                          borderRadius: "8px",
                          overflow: "hidden",
                          border: "1px solid rgba(255,255,255,0.1)",
                          marginBottom: "18px",
                          boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
                          background: "var(--surface3)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {nextEp?.still_path ? (
                          <img
                            src={imgUrl(nextEp.still_path, "w300")}
                            alt={nextEp?.name}
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                            }}
                          />
                        ) : (
                          <span
                            style={{
                              display: "inline-flex",
                              width: 32,
                              height: 32,
                              color: "var(--text3)",
                            }}
                          >
                            <PlayIcon />
                          </span>
                        )}
                      </div>

                      {/* Episode Meta */}
                      <div
                        style={{
                          fontSize: "13px",
                          fontWeight: "600",
                          color: "var(--text2)",
                          marginBottom: "4px",
                        }}
                      >
                        {t("tv.autoplay.seasonEpisode", {
                          season: selectedSeason,
                          episode: nextEp?.episode_number,
                        })}
                      </div>
                      <div
                        style={{
                          fontSize: "20px",
                          fontWeight: "700",
                          color: "white",
                          marginBottom: "8px",
                          lineHeight: "1.3",
                          wordBreak: "break-word",
                        }}
                      >
                        {nextEp?.name}
                      </div>

                      {/* Countdown */}
                      {autoplayCountdown > 0 ? (
                        <div
                          style={{
                            fontSize: "14px",
                            color: "var(--text3)",
                            marginBottom: "20px",
                          }}
                        >
                          <Trans
                            i18nKey="tv.autoplay.startingIn"
                            values={{ seconds: autoplayCountdown }}
                            components={{
                              num: (
                                <span style={{ color: "white", fontWeight: "600" }} />
                              ),
                            }}
                          />
                        </div>
                      ) : (
                        <div style={{ height: "20px", marginBottom: "20px" }} />
                      )}

                      {/* Buttons */}
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          marginTop: "4px",
                        }}
                      >
                        <button
                          className="btn btn-primary"
                          style={{
                            padding: "10px 22px",
                            fontSize: "14px",
                            fontWeight: "600",
                            background: "var(--red)",
                            borderColor: "var(--red)",
                            boxShadow: "var(--red-glow)",
                          }}
                          onClick={playNow}
                        >
                          {t("tv.autoplay.playNow")}
                        </button>
                        <button
                          className="btn btn-ghost"
                          style={{
                            padding: "10px 22px",
                            fontSize: "14px",
                            fontWeight: "600",
                            background: "rgba(255,255,255,0.05)",
                          }}
                          onClick={cancelAutoplay}
                        >
                          {t("tv.autoplay.cancel")}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {playerToast && controlsVisible && (
                  <div className="player-toast">{playerToast}</div>
                )}
                <div
                  className={`player-skip${controlsVisible ? " player-skip--visible" : ""}`}
                >
                  <button
                    type="button"
                    onClick={() => seekPlayer(-90, { relative: true })}
                    aria-label={t("player.skipBack")}
                    title={t("player.skipBack")}
                  >
                    −90s
                  </button>
                  <button
                    type="button"
                    onClick={() => seekPlayer(90, { relative: true })}
                    aria-label={t("player.skipForward")}
                    title={t("player.skipForward")}
                  >
                    +90s
                  </button>
                </div>
                <webview
                  ref={webviewRef}
                  // A fresh guest per UA mode: loadURL's userAgent override sticks
                  // to the WebContents, so it can't be unset on a reused webview.
                  key={sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"}
                  useragent={
                    sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : undefined
                  }
                  src={
                    pipOpen
                      ? "about:blank"
                      : isAsync
                        ? resolvedPlayerUrl || "about:blank"
                        : unhealthyHost
                          ? "about:blank"
                          : playerDirectUrl || "about:blank"
                  }
                  partition="persist:player"
                  allowpopups="false"
                  allowfullscreen="true"
                  sandbox={
                    sourceNoSandbox(playerSource)
                      ? undefined
                      : "allow-scripts allow-same-origin allow-forms"
                  }
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    border: "none",
                    outline: "none",
                    boxShadow: "none",
                    background: "black",
                    visibility:
                      webviewLoading || (isAsync && !resolvedPlayerUrl)
                        ? "hidden"
                        : "visible",
                  }}
                  tabIndex={-1}
                />
                <PlayerSubtitleOverlay
                  cues={appSubs.cues}
                  language={appSubs.active?.language}
                  raised={controlsVisible}
                />
                {showSubMenu && subMenuPos && (
                  <PlayerSubtitleMenu
                    position={subMenuPos}
                    onClose={() => setShowSubMenu(false)}
                    subs={appSubs}
                    pipOpen={pipOpen}
                    onOpenSettings={onSettings}
                    toggleRef={subBtnRef}
                  />
                )}
                {/* Left-side overlay button group, flex row, no fixed px offsets */}
                <div className="player-overlay-group">
                  <button
                    ref={sourceRef}
                    className="player-overlay-btn"
                    onClick={() => {
                      const rect = sourceRef.current?.getBoundingClientRect();
                      if (rect) setMenuPos({ top: rect.bottom + 6, left: rect.left });
                      setShowSubMenu(false);
                      setShowSourceMenu((v) => !v);
                    }}
                    title={t("tv.player.changeSource")}
                  >
                    <SourceIcon />
                    {PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                      t("tv.player.source")}
                  </button>
                  <button
                    ref={subBtnRef}
                    className="player-overlay-btn player-overlay-btn--subs"
                    onClick={() => {
                      const rect = subBtnRef.current?.getBoundingClientRect();
                      if (rect)
                        setSubMenuPos({
                          top: rect.bottom + 6,
                          left: Math.max(
                            12,
                            Math.min(rect.left, window.innerWidth - 372),
                          ),
                        });
                      setShowSourceMenu(false);
                      setShowSubMenu((v) => !v);
                    }}
                    title={t("playerSubtitles.button")}
                  >
                    <SubtitlesIcon />
                    {appSubs.active && <span className="player-overlay-dot" />}
                  </button>
                  {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
                  {((isAsync && !sourceIsTitleResolved(playerSource)) ||
                    (isAnime && sourceSupportsAnime(playerSource))) && (
                    <button
                      className="player-overlay-btn"
                      onClick={() => {
                        const next = dubMode === "sub" ? "dub" : "sub";
                        setDubMode(next);
                        storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                        setM3u8Url(null);
                        setInterceptedSubs([]);
                        resolvedPlayerUrlRef.current = null;
                        setResolvedPlayerUrl(null);
                        resolvingUrlRef.current = false;
                        setResolvingUrl(false);
                        setResolveError(null);
                      }}
                      title={t("tv.player.toggleSubDub")}
                    >
                      {dubMode === "sub" ? t("tv.player.sub") : t("tv.player.dub")}
                    </button>
                  )}
                  {sourceResolver(playerSource) === "embedwave" && (
                    <button
                      className="player-overlay-btn"
                      onClick={handleOpenEmbedwavePicker}
                      title={t("sources.embedwave.servers")}
                    >
                      {t("sources.embedwave.servers")}
                    </button>
                  )}
                  {matchedSource?.title && (
                    <span
                      className="player-overlay-matched"
                      title={matchedSource.title}
                    >
                      {matchedSource.title}
                    </span>
                  )}
                  {/* Blocked ads & trackers button */}
                  <button
                    className="player-overlay-btn"
                    onClick={() => {
                      setShowSourceMenu(false);
                      setShowBlockedModal(true);
                    }}
                    title={t("tv.player.blockedAdsTrackers")}
                  >
                    <ShieldBlockIcon />
                    {blockedSession > 0 && (
                      <span className="player-blocked-badge">{blockedSession}</span>
                    )}
                  </button>
                  {/* Pop-out button */}
                  <button
                    className="player-overlay-btn"
                    onClick={() => {
                      if (pipOpen) {
                        window.electron?.closePipWindow?.();
                        return;
                      }
                      const url = isAsync ? resolvedPlayerUrl : playerDirectUrl;
                      if (!url) return;
                      pipUrlRef.current = url;
                      window.electron?.openPipWindow?.(
                        url,
                        item.name ?? item.title,
                        sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : null,
                      );
                    }}
                    title={
                      pipOpen ? t("tv.player.closePopout") : t("tv.player.popOutPlayer")
                    }
                    disabled={
                      !pipOpen && (webviewLoading || !!(isAsync && !resolvedPlayerUrl))
                    }
                    style={pipOpen ? { color: "var(--red)" } : undefined}
                  >
                    <PopOutIcon />
                  </button>
                </div>
                {showSourceMenu && menuPos && (
                  <div
                    className="source-dropdown source-dropdown--fixed"
                    style={{ top: menuPos.top, left: menuPos.left }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {getGroupedSources({ type: "tv" }).map((group) => (
                      <div key={group.id} className="source-dropdown__group">
                        <div className="source-dropdown__group-label">
                          {t(`sources.groups.${group.id}`, group.label)}
                        </div>
                        {group.sources.map((src) => {
                          // A source that keeps failing (or one that cannot be
                          // resolved at all today) stays visible but cannot be
                          // picked: no silent swap to another server.
                          const unavailable =
                            src.disabled || isSourceUnavailable(src.id);
                          return (
                            <button
                              key={src.id}
                              className={
                                "source-dropdown__item" +
                                (playerSource === src.id
                                  ? " source-dropdown__item--active"
                                  : "") +
                                (unavailable ? " source-dropdown__item--disabled" : "")
                              }
                              disabled={unavailable}
                              title={unavailable ? t("sources.unavailable") : undefined}
                              onClick={() => {
                                setShowSourceMenu(false);
                                if (src.id === playerSource || unavailable) return;
                                setPlayerSource(src.id);
                                storage.set(STORAGE_KEYS.PLAYER_SOURCE, src.id);
                                setHostOverride(null);
                                setUnhealthyHost(false);
                                resetPlayerState();
                              }}
                            >
                              <span>{src.label}</span>
                              {src.tag && (
                                <span className="source-dropdown__tag">{src.tag}</span>
                              )}
                              {src.note && (
                                <span className="source-dropdown__note">
                                  {src.note}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
                <button
                  className="player-overlay-btn"
                  hidden={sourceNoDownload(playerSource)}
                  onClick={() => {
                    if (sourceNoDownload(playerSource)) return;
                    if (currentEpDownload) {
                      onGoToDownloads?.(currentEpDownload.id);
                      return;
                    }
                    setShowSourceMenu(false);
                    setShowDownload(true);
                    // Nothing resolved yet: ask for the stream now, so the
                    // modal has something to download instead of waiting.
                    if (!m3u8Url && !resolvingUrlRef.current) {
                      setPickNonce((n) => n + 1);
                    }
                  }}
                  title={
                    currentEpDownload
                      ? currentEpDownload.status === "downloading"
                        ? t("tv.player.downloadingViewInDownloads")
                        : t("tv.player.alreadyDownloadedViewInDownloads")
                      : t("tv.player.download")
                  }
                >
                  {currentEpDownload ? (
                    <span
                      className="player-downloaded-icon"
                      style={{
                        color:
                          currentEpDownload.status === "downloading"
                            ? "var(--red)"
                            : "#4caf50",
                      }}
                    >
                      {currentEpDownload.status === "downloading" ? "↓" : "✓"}
                    </span>
                  ) : (
                    <DownloadIcon />
                  )}
                  {!currentEpDownload && m3u8Url && (
                    <span className="player-overlay-dot" />
                  )}
                  {!supportsProgress && (
                    <span
                      className="player-no-progress-hint"
                      title={t("tv.player.noTrackingTitle")}
                    >
                      ⚠ {t("tv.player.noTracking")}
                    </span>
                  )}
                </button>

                {/* Skip controls are injected directly into the webview DOM*/}

                {/* AniSkip manual prompt, rendered in streambert UI, outside webview */}
                {skipPrompt && (
                  <button
                    onClick={handleManualSkip}
                    style={{
                      position: "absolute",
                      bottom: 24,
                      right: 24,
                      zIndex: 50,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 1,
                      background: "rgba(0,0,0,0.72)",
                      border: "1px solid rgba(255,255,255,0.18)",
                      borderRadius: 8,
                      color: "white",
                      cursor: "pointer",
                      padding: "9px 18px",
                      backdropFilter: "blur(6px)",
                      WebkitBackdropFilter: "blur(6px)",
                      transition: "background 0.15s, border-color 0.15s",
                      fontFamily: "var(--font-body)",
                      animation: "slideDown 0.2s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background =
                        "color-mix(in srgb, var(--red) 85%, transparent)";
                      e.currentTarget.style.borderColor =
                        "color-mix(in srgb, var(--red) 50%, transparent)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "rgba(0,0,0,0.72)";
                      e.currentTarget.style.borderColor = "rgba(255,255,255,0.18)";
                    }}
                  >
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      {t("tv.player.skip")}
                    </span>
                    <span
                      style={{
                        fontSize: 10,
                        color: "rgba(255,255,255,0.7)",
                        letterSpacing: 1,
                      }}
                    >
                      {skipPrompt === "intro"
                        ? t("tv.player.intro")
                        : t("tv.player.outro")}
                    </span>
                  </button>
                )}
              </div>

              {currentProgressKey &&
                (() => {
                  const epPct = progress[currentProgressKey] || 0;
                  const dur = durationRef.current;
                  const hasMarkers =
                    dur > 0 && (skipTimings?.intro || skipTimings?.outro);
                  return epPct > 0 || hasMarkers ? (
                    <div className="progress-bar-row">
                      <div
                        className="progress-bar-outer"
                        style={{ position: "relative" }}
                      >
                        <div
                          className="progress-bar-fill"
                          style={{ width: `${Math.min(epPct, 100)}%` }}
                        />
                        {/* AniSkip intro/outro markers */}
                        {dur > 0 && skipTimings?.intro && (
                          <div
                            title={t("tv.player.introMarker")}
                            style={{
                              position: "absolute",
                              top: 0,
                              left: `${(skipTimings.intro.startTime / dur) * 100}%`,
                              width: `${((skipTimings.intro.endTime - skipTimings.intro.startTime) / dur) * 100}%`,
                              height: "100%",
                              background: "rgba(251,191,36,0.75)",
                              borderRadius: 2,
                              pointerEvents: "none",
                            }}
                          />
                        )}
                        {dur > 0 && skipTimings?.outro && (
                          <div
                            title={t("tv.player.outroMarker")}
                            style={{
                              position: "absolute",
                              top: 0,
                              left: `${(skipTimings.outro.startTime / dur) * 100}%`,
                              width: `${((skipTimings.outro.endTime - skipTimings.outro.startTime) / dur) * 100}%`,
                              height: "100%",
                              background: "rgba(251,191,36,0.75)",
                              borderRadius: 2,
                              pointerEvents: "none",
                            }}
                          />
                        )}
                      </div>
                      <span style={{ fontSize: 12, color: "var(--text3)" }}>
                        {epPct > 0
                          ? t("tv.player.percentWatched", {
                              percent: epPct.toFixed(0),
                            })
                          : ""}
                      </span>
                    </div>
                  ) : null;
                })()}
              {sourceResolver(playerSource) === "embedwave" && (
                <PlayerServerStatus
                  current={embedwaveCurrent}
                  onOpen={handleOpenEmbedwavePicker}
                />
              )}

              {currentProgressKey && (
                <div className="progress-mark-row">
                  <span
                    style={{
                      fontSize: 12,
                      color: "var(--text3)",
                      marginRight: 4,
                    }}
                  >
                    {t("tv.player.markProgress")}
                  </span>
                  {[25, 50, 75, 100].map((p) => (
                    <button
                      key={p}
                      className="btn btn-ghost"
                      style={{ padding: "5px 14px", fontSize: 12 }}
                      onClick={() => saveProgress(currentProgressKey, p)}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="section">
            <div className="episodes-head">
              <div className="section-title">{t("tv.episodes.title")}</div>
              {currentSeasonEpisodes.length > 0 && (
                <button
                  className="btn btn-ghost"
                  onClick={() => setShowSeasonDownload(true)}
                  title={t("seasonDownload.title")}
                >
                  <DownloadIcon />{" "}
                  {selectedSeason === 0
                    ? t("tv.episodes.downloadSpecials", {
                        defaultValue: "Download Specials",
                      })
                    : t("tv.episodes.downloadSeasonNumber", {
                        number: selectedSeason,
                        defaultValue: "Download Season {{number}}",
                      })}
                </button>
              )}
            </div>
            {seasons.length > 0 && (
              <div className="season-selector">
                {seasons.map((s) => {
                  const sw = seasonWatchedMap[s.season_number] ?? "none";
                  const count =
                    s.season_number === selectedSeason
                      ? currentSeasonEpisodes.length || s.episode_count || 0
                      : s.episode_count || 0;
                  return (
                    <button
                      key={s.season_number}
                      aria-pressed={selectedSeason === s.season_number}
                      className={`season-btn ${selectedSeason === s.season_number ? "active" : ""} ${sw === "all" ? "season-watched" : sw.startsWith("some") ? "season-partial" : ""}`}
                      onClick={() => setSelectedSeason(s.season_number)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSeasonMenu({
                          x: e.clientX,
                          y: e.clientY,
                          seasonNum: s.season_number,
                        });
                      }}
                      title={t("tv.episodes.seasonRightClick")}
                    >
                      {sw === "all" && <span className="season-watched-icon">✓</span>}
                      {sw === "some25" && <PartialCircleIcon pct={25} />}
                      {sw === "some50" && <PartialCircleIcon pct={50} />}
                      {sw === "some75" && <PartialCircleIcon pct={75} />}
                      <span className="season-btn__label">
                        {s.season_number === 0
                          ? t("tv.episodes.specials")
                          : t("tv.episodes.season", { number: s.season_number })}
                      </span>
                      {count > 0 && (
                        <span
                          className="season-btn__count"
                          title={t("tv.episodeCount", { count })}
                        >
                          · {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {selectedSeason === 0 && !loadingSeason && (
              <div
                style={{
                  margin: "8px 0",
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "rgba(255,200,50,0.08)",
                  border: "1px solid rgba(255,200,50,0.2)",
                  fontSize: 12,
                  color: "var(--text3)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>⚠️</span>
                <span>{t("tv.episodes.specialsWarning")}</span>
              </div>
            )}
            {loadingSeason && (
              <div className="loader">
                <div className="spinner" />
              </div>
            )}
            {!loadingSeason &&
              (seasonData?.episodes || episodeGroupCurrentEpisodes?.length) && (
                <>
                  <div className="episodes-grid">
                    {currentSeasonEpisodes.map((ep) => {
                      const pk = `tv_${item.id}_s${selectedSeason}e${ep.episode_number}`;
                      return (
                        <EpisodeCard
                          key={ep.episode_number}
                          ep={ep}
                          itemId={item.id}
                          selectedSeason={selectedSeason}
                          epPct={progress[pk] || 0}
                          epWatched={
                            !isUnreleased(ep.air_date) &&
                            (seriesWatched || !!watched?.[pk])
                          }
                          playing={playing}
                          selectedEpNumber={selectedEp?.episode_number}
                          downloadsByEpisodeKey={downloadsByEpisodeKey}
                          restricted={restricted}
                          onPlay={playEpisode}
                          onContextMenu={setEpMenu}
                          onGoToDownloads={onGoToDownloads}
                        />
                      );
                    })}
                  </div>
                  {currentSeasonEpisodes.length > 0 && (
                    <div className="episodes-end">
                      {selectedSeason === 0
                        ? t("tv.episodes.endOfSpecials", {
                            count: currentSeasonEpisodes.length,
                            defaultValue: "End of Specials · {{count}} episodes",
                          })
                        : t("tv.episodes.endOfSeason", {
                            number: selectedSeason,
                            count: currentSeasonEpisodes.length,
                            defaultValue:
                              "End of Season {{number}} · {{count}} episodes",
                          })}
                    </div>
                  )}
                </>
              )}
          </div>
        </>
      )}

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={title}
          onClose={() => setShowTrailer(false)}
        />
      )}

      <CastSection
        cast={credits.cast}
        crew={credits.crew}
        creators={details?.created_by || []}
      />

      {onSelect && (
        <SimilarSection
          type="tv"
          id={item.id}
          apiKey={apiKey}
          onSelect={onSelect}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
        />
      )}

      {epMenu && (
        <ContextMenu
          x={epMenu.x}
          y={epMenu.y}
          isWatched={seriesWatched || !!watched?.[epMenu.pk]}
          hasProgress={(progress?.[epMenu.pk] ?? 0) > 0}
          watchedLabel={t("tv.contextMenu.markWatched")}
          unwatchedLabel={t(
            seriesWatched ? "mediaCard.undoSeries" : "tv.contextMenu.markUnwatched",
          )}
          onMarkWatched={() =>
            onMarkWatched?.(epMenu.pk, {
              ...details,
              media_type: "tv",
              season: epMenu.season ?? selectedSeason,
              episode: epMenu.episode,
              episodeName: epMenu.episodeName,
            })
          }
          onMarkUnwatched={() =>
            onMarkUnwatched?.(seriesWatched ? seriesKey : epMenu.pk)
          }
          onMarkNotStarted={() => {
            onMarkUnwatched?.(epMenu.pk);
            saveProgress?.(epMenu.pk, 0);
            storage.set("dlTime_" + epMenu.pk, null);
          }}
          onPlay={() => {
            const ep = currentSeasonEpisodes?.find(
              (entry) => entry.episode_number === epMenu.episode,
            );
            if (ep) playEpisode(ep);
          }}
          onDownload={() => {
            setDlTarget({
              season: epMenu.season ?? selectedSeason,
              episode: epMenu.episode,
            });
            setShowDownload(true);
          }}
          onClose={() => setEpMenu(null)}
        />
      )}

      {seasonMenu && (
        <ContextMenu
          x={seasonMenu.x}
          y={seasonMenu.y}
          isWatched={isSeasonWatched(seasonMenu.seasonNum)}
          watchedLabel={t("tv.contextMenu.markSeasonWatched")}
          unwatchedLabel={t(
            seriesWatched
              ? "mediaCard.undoSeries"
              : "tv.contextMenu.markSeasonUnwatched",
          )}
          onMarkWatched={() => markSeasonWatched(seasonMenu.seasonNum)}
          onMarkUnwatched={() =>
            seriesWatched
              ? onMarkUnwatched?.(seriesKey)
              : markSeasonUnwatched(seasonMenu.seasonNum)
          }
          onClose={() => setSeasonMenu(null)}
        />
      )}

      {sourcePicker && (
        <ArabicSourcePicker
          candidates={sourcePicker}
          sourceLabel={PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ?? ""}
          onPick={handlePickCandidate}
          onClose={() => setSourcePicker(null)}
        />
      )}

      {embedwavePickerOpen && (
        <EmbedwaveSourcePicker
          providers={embedwaveProviders}
          loading={embedwaveLoading}
          current={embedwaveCurrent}
          pin={getPreferredSelection(playerSource, mediaKeyForServer)}
          onLoadSources={handleLoadEmbedwaveSources}
          onPickSource={handlePickEmbedwaveSource}
          onForget={handleForgetEmbedwavePin}
          onClose={() => setEmbedwavePickerOpen(false)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showSeasonDownload && (
        <SeasonDownloadModal
          onClose={() => setShowSeasonDownload(false)}
          item={d}
          season={selectedSeason}
          episodes={currentSeasonEpisodes}
          apiKey={apiKey}
          defaultSourceId={playerSource}
          onNotify={onNotify}
          onViewDownloads={() => onGoToDownloads?.()}
        />
      )}

      {showDownload && (
        <DownloadModal
          onClose={() => {
            setShowDownload(false);
            setDlTarget(null);
          }}
          m3u8Url={dlTarget && !dlTargetIsPlaying ? null : m3u8Url}
          streamHeaders={
            dlTarget && !dlTargetIsPlaying
              ? {}
              : streamHeadersRef.current.url === m3u8Url
                ? streamHeadersRef.current.headers
                : {}
          }
          followRedirects={
            dlTarget && !dlTargetIsPlaying
              ? true
              : streamHeadersRef.current.url === m3u8Url
                ? streamHeadersRef.current.followRedirects !== false
                : true
          }
          seriesName={item.name || item.title}
          subtitles={dlTarget && !dlTargetIsPlaying ? [] : interceptedSubs}
          mediaName={dlMediaName}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          onNotify={onNotify}
          onViewDownloads={() => onGoToDownloads?.()}
          resolve={
            dlTarget
              ? {
                  ...downloadResolveArgs,
                  season: dlTarget.season,
                  episode: dlTarget.episode,
                }
              : downloadResolveArgs
          }
          mediaId={item.id}
          mediaType="tv"
          season={dlTarget?.season ?? selectedSeason}
          episode={dlTarget?.episode ?? selectedEp?.episode_number}
          posterPath={d.poster_path}
          tmdbId={item.id}
        />
      )}
    </div>
  );
}

// ── EpisodeCard ────────────────────────────────────────────────────────────
// Isolated memo'd component so progress-bar updates (every 5s) only re-render
// the one currently-playing card, not all 24+ cards in the grid.

const EpisodeCard = memo(function EpisodeCard({
  ep,
  itemId,
  selectedSeason,
  epPct,
  epWatched,
  playing,
  selectedEpNumber,
  downloadsByEpisodeKey,
  restricted,
  onPlay,
  onContextMenu,
  onGoToDownloads,
}) {
  const { t } = useTranslation();
  const pk = `tv_${itemId}_s${selectedSeason}e${ep.episode_number}`;
  const isPlaying = playing && selectedEpNumber === ep.episode_number;
  const epUnreleased = isUnreleased(ep.air_date);
  const epDownload =
    downloadsByEpisodeKey.get(`s${selectedSeason}e${ep.episode_number}`) ?? null;
  const airDate = parseAirDate(ep.air_date);
  const metaParts = [
    airDate
      ? airDate.toLocaleDateString(i18n.language, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : null,
    ep.runtime
      ? t("tv.episodes.runtimeMin", {
          minutes: ep.runtime,
          defaultValue: "{{minutes}} min",
        })
      : null,
  ].filter(Boolean);
  const openMenu = (event, point = null) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    onContextMenu({
      x: point ? point.x : Math.round(rect.left),
      y: point ? point.y : Math.round(rect.bottom + 4),
      pk,
      season: selectedSeason,
      episode: ep.episode_number,
      episodeName: ep.name,
    });
  };

  return (
    <div
      className={`episode-card ${isPlaying ? "playing" : ""} ${epWatched ? "ep-watched" : ""} ${restricted ? "episode-card--restricted" : ""} ${epUnreleased ? "episode-card--unreleased" : ""}`}
      role="button"
      tabIndex={restricted || epUnreleased ? -1 : 0}
      aria-disabled={restricted || epUnreleased}
      onKeyDown={(event) => {
        if (
          event.target !== event.currentTarget ||
          restricted ||
          epUnreleased ||
          event.repeat
        )
          return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onPlay(ep);
        }
      }}
      onClick={() => (restricted || epUnreleased ? null : onPlay(ep))}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!restricted && !epUnreleased) {
          openMenu(e, { x: e.clientX, y: e.clientY });
        }
      }}
      style={epUnreleased ? { cursor: "default" } : undefined}
    >
      <div className="episode-thumb">
        {ep.still_path ? (
          <img src={imgUrl(ep.still_path, "w300")} alt={ep.name} loading="lazy" />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text3)",
            }}
          >
            <PlayIcon />
          </div>
        )}
        {restricted ? (
          <div className="episode-restricted-overlay">
            🔒<span>{t("tv.episodes.inappropriateAge")}</span>
          </div>
        ) : epUnreleased ? (
          <div className="episode-restricted-overlay">
            🔒<span>{t("tv.episodes.unreleased")}</span>
            <span>{getDaysUntilRelease(ep.air_date)}</span>
          </div>
        ) : isPlaying ? (
          <div className="episode-playing-badge">
            <span className="episode-playing-dot" />
            {t("tv.episodes.playing")}
          </div>
        ) : (
          <div className="episode-thumb-play">
            <PlayIcon />
          </div>
        )}
        {epWatched && !epUnreleased && (
          <span
            className="ep-thumb-tick"
            title={t("tv.episodes.watchedTick", { defaultValue: "Watched" })}
          >
            <WatchedIcon size={18} />
          </span>
        )}
        {!epWatched && epPct > 0 && (
          <span
            className="ep-thumb-progress"
            title={t("tv.episodes.inProgress", {
              percent: Math.round(epPct),
              defaultValue: "In progress",
            })}
          >
            <span
              className="ep-thumb-progress__fill"
              style={{ width: `${Math.min(epPct, 100)}%` }}
            />
          </span>
        )}
      </div>
      <div className="episode-info">
        <div
          className="episode-num"
          style={{ display: "flex", alignItems: "center", gap: 5 }}
        >
          E{ep.episode_number}
          {epDownload && (
            <span
              className="ep-downloaded-badge"
              title={
                epDownload.status === "downloading"
                  ? t("tv.episodes.downloadingClickView")
                  : t("tv.episodes.downloadedClickView")
              }
              style={{
                borderColor:
                  epDownload.status === "downloading"
                    ? "color-mix(in srgb, var(--red) 50%, transparent)"
                    : "rgba(72,199,116,0.5)",
                color: epDownload.status === "downloading" ? "var(--red)" : "#4caf50",
                background:
                  epDownload.status === "downloading"
                    ? "color-mix(in srgb, var(--red) 12%, transparent)"
                    : "rgba(72,199,116,0.18)",
              }}
              onClick={(e) => {
                e.stopPropagation();
                onGoToDownloads?.(epDownload.id);
              }}
            >
              ↓
            </span>
          )}
        </div>
        <div className="episode-name" title={ep.name}>
          {ep.name}
        </div>
        {metaParts.length > 0 && (
          <div className="episode-meta" title={metaParts.join(" · ")}>
            {metaParts.join(" · ")}
          </div>
        )}
        <EpisodeDesc overview={ep.overview} episodeName={ep.name} />
      </div>
      {!restricted && !epUnreleased && (
        <button
          type="button"
          className="episode-more-btn"
          aria-label={t("tv.episodes.episodeActions", {
            defaultValue: "Episode actions",
          })}
          title={t("tv.episodes.episodeActions", {
            defaultValue: "Episode actions",
          })}
          aria-haspopup="menu"
          onClick={openMenu}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <MoreIcon />
        </button>
      )}
    </div>
  );
});
